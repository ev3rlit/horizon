// Two equal-area masks have different connectivity and perimeter. Never use candidate-specific cuts.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { extent } from './context.mjs'
const root = mkdtempSync(join(tmpdir(), 'wall-control-'))
try {
  const n = 512,
    count = n * n
  function fixture(name, xs) {
    const dir = join(root, name)
    mkdirSync(dir)
    const data = new Float32Array(count * 10)
    for (let i = 0; i < count; i++) data[3 * i] = 0.25
    for (const [x, y] of xs) {
      const i = y * n + x
      data[3 * i] = 0
      data[6 * count + i] = 0.5
      data[7 * count + i] = -0.001
    }
    writeFileSync(join(dir, '512-0.f32'), data)
    execFileSync(process.execPath, [
      '--import',
      'tsx',
      fileURLToPath(new URL('./wall.mjs', import.meta.url)),
      dir,
      join(root, 'ref'),
    ])
    const report = JSON.parse(readFileSync(join(dir, 'wall.json')))
    assert.equal(report.cut, 0.125)
    return report.measured
  }
  const square = fixture('ref', [
    [3, 3],
    [4, 3],
    [3, 4],
    [4, 4],
  ])
  const split = fixture('split', [
    [3, 3],
    [4, 4],
    [7, 7],
    [8, 8],
  ])
  assert.equal(square.coverage, split.coverage)
  assert.equal(square.components, 1)
  assert.equal(split.components, 2)
  assert.equal(split.largestAreaFraction, 2 / count)
  assert.equal(square.interiorEdgeMPerM2, 8 / (n * extent))
  assert.equal(split.interiorEdgeMPerM2, 16 / (n * extent))
  assert.ok(Math.abs(square.meanHeightDeltaMm + 1) < 1e-6)
  assert.equal(square.meanRoughnessDelta, 0.5)
  const empty = fixture('empty', [])
  assert.equal(empty.coverage, 0)
  assert.equal(empty.components, 0)
  assert.equal(empty.meanHeightDeltaMm, null)
  assert.equal(empty.meanRoughnessDelta, null)
  console.log('Wall controls passed: area, connectivity, perimeter, channel deltas and empty mask')
} finally {
  rmSync(root, { recursive: true, force: true })
}
