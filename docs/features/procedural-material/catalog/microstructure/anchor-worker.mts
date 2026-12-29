// One registered substrate. No reference is opened in this observer.
// Keep exactly the same four measurements as in the pre-change windows.
import { renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { read, hash } from '../improvement/reference.mjs'
import { colorForComparison } from '../improvement/grid-color.mjs'
import { tileValues } from '../improvement/observations.mts'
import { bands, describe } from './measures.mts'
async function sample() {
  const { output, record, usable } = read(process.argv[2])
  const { id, width, height, extentM, plates, ...meta } = record
  const { path, ...plate } = plates[0]
  assert.equal(plates.length, 1)
  const n = width * height
  const data = Buffer.allocUnsafeSlow(64 * n)
  let offset = 0
  for await (const part of process.stdin) {
    assert.ok(part.length + offset <= data.length)
    part.copy(data, offset)
    offset += part.length
  }
  assert.equal(offset, data.length)
  const raw = hash(data)
  const planes = Array.from(
    { length: 4 },
    (_, i) => new Float32Array(data.buffer, data.byteOffset + 16 * i * n, 4 * n),
  )
  colorForComparison(planes[0], plate.backend)
  const { set } = tileValues({ x: 0, y: 0, width, height, planes }, extentM)
  const points = new Float32Array(7 * 4 * 128 * 128)
  let k = 0
  for (const v of [0.25, 0.75])
    for (const u of [0.25, 0.75]) {
      const mid = Math.floor(height * v) * width + Math.floor(width * u)
      for (let y = -64; y < 64; y++)
        for (let x = -64; x < 64; x++) {
          const i = mid + y * width + x
          for (let j = 0; j < 3; j++) points[k++] = planes[0][4 * i + j]
          points[k++] = planes[2][4 * i]
          points[k++] = planes[2][4 * i + 1]
          points[k++] = set.heightM[i]
          points[k++] = set.roughness[i]
        }
    }
  assert.equal(k, points.length)
  const samples = [
    { ...plate, raw, statistics: describe(set), frequencies: bands(set, usable), windows: hash(points) },
  ]
  const dest = join(output, id)
  writeFileSync(dest + '.bin', points)
  writeFileSync(dest + '.part', JSON.stringify({ id, width, height, extentM, ...meta, samples }) + '\n')
  renameSync(dest + '.part', dest + '.json')
}
sample().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
