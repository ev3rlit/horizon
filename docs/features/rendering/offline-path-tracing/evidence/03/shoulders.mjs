// Paired linear measurements on the two predeclared close-up regions, without display.
import { readFileSync, writeFileSync } from 'node:fs'
import { scanFrame } from '../../../../../../examples/rendering/spatial-scan/offline.ts'
import { prepareTrace, pathTrace } from '@everlight/rendering/offline'
import assert from 'node:assert/strict'
const read = (file) =>
  JSON.parse(readFileSync(new URL('../../fixtures/02/' + file + '.json', import.meta.url)))
const { seeds, statistics } = read('criteria')
const { size, roi, camera } = read('shots').views[2]
const spp = 16
const paired = {}
const names = ['left', 'right']
for (const side of [1, -1]) {
  const frame = scanFrame(1, { detail: true, sunSide: side })
  assert.deepEqual(frame.size, size)
  const samples = []
  for (const seed of seeds) {
    const { key, integrator } = prepareTrace(frame, pathTrace(spp, seed))
    const values = { seed, key }
    for (const name of names) {
      const [x, y, w, h] = roi[name]
      const sums = { emission: 0, direct: 0, indirect: 0 }
      for (let j = y; j < y + h; j++)
        for (let i = x; i < x + w; i++)
          for (let n = 0; n < spp; n++) {
            const result = integrator.sample(i, j, n)
            for (const channel of Object.keys(sums)) {
              const [r, g, b] = result[channel]
              sums[channel] += 0.2126 * r + 0.7152 * g + 0.0722 * b
            }
          }
      for (const k of Object.keys(sums)) sums[k] /= w * h * spp
      const total = sums.emission + sums.direct + sums.indirect
      assert(Number.isFinite(total))
      values[name] = { ...sums, total }
    }
    samples.push(values)
    console.log(side, seed, values.left.total, values.right.total)
  }
  paired[side] = { source: frame.sourceKey, view: frame.viewKey, samples }
}
const intervals = {}
for (const name of names) {
  const diff = seeds.map((_, i) => paired[-1].samples[i][name].total - paired[1].samples[i][name].total)
  const mean = diff.reduce((a, b) => a + b) / diff.length
  const margin =
    statistics.t7 *
    Math.sqrt(diff.reduce((a, b) => a + (b - mean) ** 2, 0) / (diff.length - 1) / diff.length)
  intervals[name] = { mean, low: mean - margin, high: mean + margin }
}
console.log(intervals)
const pass =
  (intervals.left.low > 0 && intervals.right.high < 0) ||
  (intervals.left.high < 0 && intervals.right.low > 0)
writeFileSync(
  new URL('shoulders.json', import.meta.url),
  JSON.stringify(
    {
      size,
      camera,
      roi: { left: roi.left, right: roi.right },
      spp,
      paired,
      intervals,
      oppositeAt16: pass,
    },
    null,
    2,
  ) + '\n',
)
