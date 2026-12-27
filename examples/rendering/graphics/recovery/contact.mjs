// Post-hoc diagnostic outside the eight pre-registered scanlines. Hold the
// scene, device, and sample indices fixed. Never feed this selection to gate().
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { gunzipSync, gzipSync } from 'node:zlib'
import { sha, inputHash } from '../verify/records.mjs'
import { cast, cameraZ } from '../verify/surface.mjs'
import { readFrame } from '../verify/rgb.mjs'

const base = 'docs/features/graphics/v1/measurements/'
const path = base + 'recovery/contact.json.gz'
const local = 'artifacts/graphics-v1-04/'
const raw = readFileSync(base + 'input.json')
assert.equal(sha(raw), inputHash)
const input = JSON.parse(raw)
const read = (p) => JSON.parse(gunzipSync(readFileSync(p)))
const phases = { approach: 228, braking: 240, stopped: 288 }
const frames = Object.values(phases).flatMap((start) => Array.from({ length: 12 }, (_, i) => start + i))
const profiles = {
  webgpu: ['native', 'spatial', 'temporal', 'taa'],
  webgl2: ['native', 'spatial', 'temporal', 'taa', 'temporal-covered', 'taa-covered'],
}

// Centred at the second marker. Start below its lower projected tangent and
// keep only pixels hitting the flat road, rejecting posts and the nearby block.
export function band(h, seq) {
  assert([720, 1080].includes(h) && frames.includes(seq))
  const {
    position: [x, y, z],
    radius: r,
  } = input.spheres[1]
  const d = cameraZ(seq) - z,
    a = input.route.eye - y,
    w = (h * 16) / 9,
    focus = h / 2 / Math.tan(input.route.fov / 2)
  const tangent = (a * d + r * Math.sqrt(d * d + a * a - r * r)) / (d * d - r * r)
  const half = (focus * r) / (2 * d),
    center = w / 2 + (focus * x) / d,
    top = h / 2 + focus * tangent
  const picks = []
  for (let j = Math.ceil(top - 0.5); j + 0.5 < top + half; j++) {
    for (let i = Math.ceil(center - half - 0.5); i + 0.5 < center + half; i++) {
      const ray = cast(input, seq, (i + 0.5 - w / 2) / focus, (j + 0.5 - h / 2) / focus)
      if (ray.id === 'bed') picks.push(j * w + i)
    }
  }
  assert(picks.length > 0)
  return picks
}
const indices = (h) => frames.map((seq) => ({ seq, picks: band(h, seq) }))
function source(api, h, key) {
  const [mode, version = 'baseline'] = key.split('-')
  const id = [api, h, mode, version].join('-')
  const capture = read(base + (api === 'webgl2' ? 'recovery/' : '') + id + '.json.gz').capture
  assert.deepEqual(
    [capture.input, capture.height, capture.api, capture.data.mode, capture.data.version],
    [inputHash, h, api, mode, version],
  )
  const dir =
    local +
    (api === 'webgl2' ? 'staged/' : '') +
    [version, api, h, mode].join('/') +
    '/capture.json.frames/'
  return { capture, dir }
}
export async function collect() {
  const samples = []
  for (const h of [720, 1080]) {
    const masks = indices(h)
    for (const [api, keys] of Object.entries(profiles))
      for (const key of keys) {
        const { capture, dir } = source(api, h, key)
        const values = []
        for (const { seq, picks } of masks) {
          const { digest } = capture.data.pixels[seq - 60]
          const image = await readFrame(dir + seq + '.gz', (h * h * 16) / 3, digest)
          const data = Buffer.alloc(picks.length * 3)
          let j = 0
          for (const i of picks) {
            for (let k = 0; k < 3; k++) data[j++] = image[3 * i + k]
          }
          values.push({ seq, digest, data: data.toString('base64') })
        }
        samples.push({ api, h, key, id: capture.id, values })
      }
  }
  return samples
}
function metric() {
  let sum = 0,
    n = 0,
    large = 0,
    brighter = 0,
    max = 0,
    at = null
  const bins = new Uint32Array(256)
  return {
    add(d, seq, x, y) {
      n++
      const v = Math.abs(d)
      bins[v]++
      sum += v
      if (v > 8) large++
      if (d > 8) brighter++
      if (v > max) {
        max = v
        at = { seq, x, y, d }
      }
    },
    result() {
      assert(n > 0)
      const q = (p) => {
        let seen = 0
        for (let i = 0; i < bins.length; i++) if ((seen += bins[i]) * 100 >= p * n) return i
        throw Error('invalid histogram')
      }
      return { n, mean: sum / n, p95: q(95), p99: q(99), large, brighter, max, at }
    },
  }
}
export function inspectContact(samples = read(path)) {
  const result = {}
  let offset = 0
  for (const h of [720, 1080]) {
    const masks = indices(h)
    for (const [api, keys] of Object.entries(profiles)) {
      const decoded = {}
      for (const key of keys) {
        const { capture } = source(api, h, key)
        const item = samples[offset++]
        assert.deepEqual(
          [item.api, item.h, item.key, item.id, item.values.length],
          [api, h, key, capture.id, frames.length],
        )
        decoded[key] = item.values.map(({ seq, digest, data }, i) => {
          const expected = capture.data.pixels[seq - 60]
          assert.deepEqual([seq, digest], [masks[i].seq, expected.digest])
          assert.equal(expected.seq, seq)
          const values = Buffer.from(data, 'base64')
          assert.equal(values.length, masks[i].picks.length * 3)
          return values
        })
      }
      for (const key of keys.slice(1)) {
        const row = {}
        result[[api, h, key].join('-')] = row
        for (const [phase, start] of Object.entries(phases)) {
          const m = metric()
          let different = 0
          masks.forEach(({ seq, picks }, i) => {
            if (seq < start || seq >= start + 12) return
            const v = decoded[key][i],
              ref = decoded.native[i],
              original = decoded[key.split('-')[0]][i]
            for (let j = 0; j < picks.length; j++) {
              const w = (h * 16) / 9,
                p = picks[j],
                k = 3 * j
              let d = 0,
                delta = 0
              for (let ch = 0; ch < 3; ch++) {
                const change = v[k + ch] - ref[k + ch]
                if (Math.abs(change) > Math.abs(d)) d = change
                delta += Math.abs(v[k + ch] - original[k + ch])
              }
              m.add(d, seq, p % w, Math.floor(p / w))
              if (delta) different++
            }
          })
          row[phase] = { ...m.result(), different }
        }
      }
    }
  }
  assert.equal(offset, samples.length)
  return result
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const archive = process.argv.includes('--archive')
  const fromRaw = archive || process.argv.includes('--local') ? await collect() : null
  if (fromRaw) inspectContact(fromRaw)
  if (archive) writeFileSync(path, gzipSync(JSON.stringify(fromRaw), { level: 9 }), { flag: 'wx' })
  if (fromRaw) assert.deepEqual(fromRaw, read(path))
  console.log(JSON.stringify(inspectContact(), null, 2))
}
