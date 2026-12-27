import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { pathToFileURL } from 'node:url'
import { fixed } from './motion-check.mjs'

// The prior test measures pre-display luminance on eight scanlines. Independently
// check every displayed pixel, including top/bottom corners, against the same
// unjittered frame. No thresholding of a candidate decides which pixels to include.
function error() {
  const hist = new Uint32Array(256)
  let total = 0,
    sum = 0,
    peak = -1,
    where
  return {
    add(v, i, seq) {
      hist[v]++
      total++
      sum += v
      if (v > peak) {
        peak = v
        where = [seq, i % 320, Math.floor(i / 320)]
      }
    },
    finish() {
      assert(total > 0)
      const at = (p) => {
        let n = 0
        for (const [i, count] of hist.entries()) {
          n += count
          if (n * 100 >= p * total) return i
        }
      }
      return { n: total, mean: sum / total, p95: at(95), p99: at(99), max: peak, where }
    },
  }
}
const foreground = 36
export function inspectEdges(ref, base, alt) {
  const covered = error(),
    uncovered = error(),
    all = error()
  let improved = 0,
    worse = 0,
    changed = 0,
    still = 0,
    front = 0,
    worsenedFront = 0,
    outside = 0
  for (let i = 0; i < 240; i++) {
    const seq = i + 60
    const original = base[i].screen,
      candidate = alt[i].screen,
      camera = ref[i].screen
    assert.equal(camera.length, 320 * 180 * 3)
    assert(original.length === candidate.length && candidate.length === camera.length)
    for (let k = 0; k < camera.length; k += 3) {
      const b = camera[k],
        v = candidate[k],
        e = Math.abs(v - b)
      assert(b === foreground || b === 109 || b === 191 || b === 247)
      for (const bytes of [camera, original, candidate])
        assert(bytes[k] === bytes[k + 1] && bytes[k] === bytes[k + 2])
      all.add(e, k / 3, seq)
      if (original[k] === v) continue
      changed++
      if (seq < 120 || seq >= 240) still++
      if (b === foreground) front++
      if (Math.abs(((k / 3) % 320) + 0.5 - (40.2 + Math.min(120, Math.max(0, seq - 119)) * 2.02)) > 16)
        outside++
      const old = Math.abs(original[k] - b)
      if (e < old) improved++
      if (e > old) {
        worse++
        if (b === foreground) worsenedFront++
      }
    }
    if (seq < 120 || seq >= 240) continue
    const previous = ref[i - 1].screen
    for (let k = 0; k < camera.length; k += 3) {
      const inside = camera[k] === foreground
      if (
        (previous[k] === foreground) === inside ||
        (ref[i + 1].screen[k] === foreground) !== inside ||
        (ref[i + 2].screen[k] === foreground) !== inside
      )
        continue
      for (let age = 0; age < 3; age++) {
        const e = Math.abs(alt[i + age].screen[k] - ref[i + age].screen[k])
        ;(inside ? covered : uncovered).add(e, k / 3, seq + age)
      }
    }
  }
  return {
    changed,
    improved,
    worse,
    still,
    front,
    worsenedFront,
    outside,
    covered: covered.finish(),
    uncovered: uncovered.finish(),
    all: all.finish(),
  }
}

export function fullFrame(api, initialOnly = false) {
  const read = (name) =>
    JSON.parse(
      gunzipSync(
        readFileSync('docs/features/graphics/v1/measurements/recovery/' + name + '-' + api + '.json.gz'),
      ),
    )
  const a = read('motion'),
    b = initialOnly ? null : read('trailing')
  const reference = fixed(a.reference.data, 'reference')
  const results = {}
  for (const mode of ['taa', 'up']) {
    const base = fixed(a[mode].data, mode)
    const compare = (alt) => inspectEdges(reference, base, alt)
    const fresh = mode + 'Fresh'
    results[mode] = {
      baseline: compare(base),
      first: compare(fixed(a[fresh].data, fresh)),
      ...(b && { trailing: compare(fixed(b[fresh].data, fresh)) }),
    }
  }
  return results
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const result = {}
  for (const api of ['webgpu', 'webgl2'])
    result[api] = fullFrame(api, process.argv.includes('--initial'))
  console.log(JSON.stringify(result, null, 2))
}
