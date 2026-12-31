import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
const fixture = (name) =>
  JSON.parse(
    readFileSync(
      new URL(
        '../../../../docs/features/rendering/offline-path-tracing/fixtures/02/' + name + '.json',
        import.meta.url,
      ),
    ),
  )
// Keep the original camera and shutter contract, but never reopen an old low-resolution film.
export function read(name) {
  const data = fixture(name)
  if (name === 'shots') {
    const native = fixture('native')
    assert.equal(native.schema, 'tracing.native.1')
    data.views = data.views.map((view, i) => {
      const next = native.views[i]
      assert(view.scene === next.scene && view.detail === next.detail)
      return { ...view, ...next }
    })
  }
  return data
}
export const { seeds, spp, statistics, reference, budget, production } = read('criteria')
export const names = ['structure', 'desert', 'detail', 'room']
export const digest = (a) => createHash('sha256').update(a).digest('hex')
export const load64 = (path) => {
  const b = readFileSync(path)
  assert.equal(b.byteLength % 8, 0)
  return new Float64Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength))
}
export const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length
export function stats(a) {
  const b = a.toSorted((x, y) => x - y),
    n = b.length
  assert(n && b.every(Number.isFinite))
  return { min: b[0], median: (b[n >> 1] + b[(n - 1) >> 1]) / 2, max: b.at(-1) }
}
export function paired(a) {
  assert.equal(a.length, seeds.length)
  const m = mean(a),
    d = statistics.t7 * Math.sqrt(mean(a.map((x) => (x - m) ** 2)) / (a.length - 1))
  return { mean: m, lower: m - d, upper: m + d }
}
export function zones(name) {
  if (name === 'room') return { mask: read('d06').mask }
  const { roi, size } = read('shots').views[names.indexOf(name)]
  return Object.fromEntries(
    Object.entries(roi).map(([k, [x, y, w, h]]) => [
      k,
      Array.from({ length: w * h }, (_, j) => (y + Math.floor(j / w)) * size[0] + x + (j % w)),
    ]),
  )
}
export function metrics(name, product, reference, other = reference) {
  assert.equal(product.length, reference.length)
  assert.equal(other.length, reference.length)
  const rows = {}
  let index = 0
  for (const [zone, pixels] of Object.entries(zones(name))) {
    let squares = 0,
      base = 0,
      bias = 0,
      light = 0
    for (let j = 0; j < pixels.length; j++, index += 9) {
      for (let c = 0; c < 3; c++) {
        const k = index + c
        const channel = (a) => a[k] + a[k + 3] + a[k + 6]
        const r = channel(reference),
          d = channel(product) - channel(other)
        assert(Number.isFinite(d) && Number.isFinite(r))
        const y = [0.2126, 0.7152, 0.0722][c]
        squares += d * d
        base += r * r
        bias += y * d
        light += y * r
      }
    }
    const n = pixels.length,
      rmse = Math.sqrt(squares / (3 * n))
    rows[zone] = {
      rmse,
      nrmse: rmse / Math.max(statistics.blackFloor, Math.sqrt(base / (3 * n))),
      bias: bias / Math.max(statistics.blackFloor * n, light),
      Y: light / n,
    }
  }
  assert.equal(index, product.length)
  return rows
}
