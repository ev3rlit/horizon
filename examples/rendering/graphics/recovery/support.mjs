// Reconstruct the jittered support behind the displayed changes. This is a
// classification of the second captures, not an extra renderer run.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { pathToFileURL } from 'node:url'
import { fixed } from './motion-check.mjs'

const w = 320,
  h = 180
export function probes(seq, x, y, up) {
  const rw = up ? 214 : 320,
    rh = up ? 120 : 180
  const phase = 1 + (seq % (up ? 18 : 8))
  const offset = (base) =>
    [...phase.toString(base)].reverse().reduce((s, v, i) => s + Number(v) * base ** (-1 - i), -0.5)
  const jx = offset(2),
    jy = offset(3)
  const cx = 40.2 + 2.02 * Math.min(Math.max(seq - 119, 0), 120)
  const ax = ((x + 0.5) * rw) / w + jx - 0.5,
    ay = ((y + 0.5) * rh) / h + jy - 0.5
  const projected = (k) => 160 + ((k - 160) * 4) / 4.002
  const lo = Math.min(cx - 11.8, projected(cx - 11.8)),
    hi = Math.max(cx + 11.8, projected(cx + 11.8))
  const margin = (ix, iy) => {
    const u = ((ix + 0.5 - jx) * w) / rw,
      v = ((iy + 0.5 - jy) * h) / rh
    return Math.min(u - lo, hi - u, 42.3 - Math.abs(v - h / 2))
  }
  const qx = Math.round(ax),
    qy = Math.round(ay)
  const delta = ((qx - ax) * w) / rw
  let nearest = margin(qx, qy),
    highest = -Infinity
  for (const j of [Math.floor(ay), Math.ceil(ay)])
    for (const i of [Math.floor(ax), Math.ceil(ax)]) highest = Math.max(highest, margin(i, j))
  return { highest, nearest, delta }
}
export function classify(api) {
  const read = (variant) =>
    JSON.parse(
      gunzipSync(
        readFileSync(
          'docs/features/graphics/v1/measurements/recovery/' + variant + '-' + api + '.json.gz',
        ),
      ),
    )
  const a = read('motion'),
    b = read('trailing')
  const ref = fixed(a.reference.data, 'reference')
  const results = {}
  for (const mode of ['taa', 'up']) {
    const before = fixed(a[mode].data, mode)
    const after = fixed(b[mode + 'Fresh'].data, mode + 'Fresh')
    const data = {}
    for (let i = 0; i < 240; i++) {
      const base = before[i].screen,
        trial = after[i].screen,
        truth = ref[i].screen
      for (let k = 0; k < trial.length; k += 3) {
        if (trial[k] === base[k]) continue
        const x = (k / 3) % w,
          y = Math.floor(k / 3 / w),
          seq = i + 60
        const { highest, nearest, delta } = probes(seq, x, y, mode === 'up')
        const fg = truth[k] === 36,
          better = Math.abs(trial[k] - truth[k]) < Math.abs(base[k] - truth[k])
        const key = fg ? 'front' : better ? 'clear' : 'other'
        const group = (data[key] ??= {
          n: 0,
          earlier: 0,
          backward: 0,
          edge: 0,
          ambiguous: 0,
          forward: 0,
          inside: 0,
        })
        group.n++
        if (fg && ref[i + 1]?.screen[k] !== 36) group.earlier++
        if (delta < -0.00025) group.backward++
        if (delta > 0.00025) group.forward++
        if (nearest > 0.01) group.inside++
        if (highest > 0.01) group.edge++
        else if (highest >= -0.01) group.ambiguous++
      }
    }
    results[mode] = data
  }
  return results
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const api = process.argv[2]
  if (api) assert(api === 'webgpu' || api === 'webgl2')
  for (const id of api ? [api] : ['webgpu', 'webgl2'])
    console.log(JSON.stringify({ api: id, ...classify(id) }, null, 2))
}
