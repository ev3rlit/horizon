// A replay of the unmodified baseline. Keep a small stratified set of
// procedural texels for offline moment calculations, never for generation.
import assert from 'node:assert/strict'
import { writeFileSync, renameSync } from 'node:fs'
import { join } from 'node:path'
import { materialSamples } from '@everlight/rendering/material'
import { read, hash } from '../improvement/reference.mjs'
import { colorForComparison } from '../improvement/grid-color.mjs'
import { describe, bands } from './measures.mts'

async function main() {
  const { record, output, frozen, usable, old } = read(process.argv[2])
  const { id, width, height, extentM, plates, ...rest } = record
  assert.equal(plates.length, 1)
  const { path, ...plate } = plates[0]
  const n = width * height
  const data = Buffer.allocUnsafeSlow(n * 64)
  let written = 0
  for await (const chunk of process.stdin) {
    assert.ok(written + chunk.length <= data.length)
    chunk.copy(data, written)
    written += chunk.length
  }
  assert.equal(written, data.length)
  const raw = hash(data)
  assert.equal(raw, frozen, id)
  const planes = Array.from(
    { length: 4 },
    (_, i) => new Float32Array(data.buffer, data.byteOffset + i * n * 16, n * 4),
  )
  colorForComparison(planes[0], plate.backend)
  const sample = materialSamples({ width, height, x: 0, y: 0, planes }, extentM)
  assert.deepEqual(bands(sample, usable), old, id)
  const heightM = Float32Array.from(sample.heightM!, (h, i) => h - 0.5 * planes[3][4 * i + 3])
  const statistics = describe({ ...sample, heightM })
  const k = 128
  assert.ok(Math.min(width, height) >= k * 2)
  const dataPoints = new Float32Array(7 * 4 * k * k)
  let cursor = 0
  for (const fy of [0.25, 0.75])
    for (const fx of [0.25, 0.75]) {
      const left = Math.floor(width * fx) - k / 2
      const top = Math.floor(height * fy) - k / 2
      for (let y = 0; y < k; y++)
        for (let x = 0; x < k; x++) {
          const i = (top + y) * width + left + x
          for (let c = 0; c < 3; c++) dataPoints[cursor++] = planes[0][4 * i + c]
          dataPoints[cursor++] = planes[2][4 * i]
          dataPoints[cursor++] = planes[2][4 * i + 1]
          dataPoints[cursor++] = heightM[i]
          dataPoints[cursor++] = sample.roughness[i]
        }
    }
  assert.equal(cursor, dataPoints.length)
  const file = join(output, id)
  writeFileSync(file + '.bin', dataPoints)
  const samples = [{ ...plate, raw, statistics, windows: hash(dataPoints) }]
  writeFileSync(file + '.part', JSON.stringify({ id, width, height, extentM, ...rest, samples }) + '\n')
  renameSync(file + '.part', file + '.json')
}
main().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
