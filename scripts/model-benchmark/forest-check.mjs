// Identical colour counts, different spatial groupings. A missing class must stay missing.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
const dir = mkdtempSync(join(tmpdir(), 'forest-check-'))
try {
  const n = 512,
    count = n * n
  function sample(select, flip = false) {
    const buf = new Float32Array(10 * count)
    for (let i = 0; i < count; i++) {
      const green = select(i % n, Math.floor(i / n))
      buf.set(green ? [0.2, 0.2, 0.04] : [0.6, 0.2, 0.03], 3 * i)
      buf[6 * count + i] = green !== flip ? 0.75 : 0.25
      buf[7 * count + i] = green ? 0.001 : 0
    }
    writeFileSync(join(dir, '512-0.f32'), buf)
    execFileSync(process.execPath, [
      '--import',
      'tsx',
      fileURLToPath(new URL('./forest.mjs', import.meta.url)),
      dir,
    ])
    return JSON.parse(readFileSync(join(dir, 'forest.json'))).measured
  }
  const half = (x) => x < n / 2
  const grouped = sample(half),
    stripes = sample((x) => x % 2 === 0),
    swap = sample(half, true),
    flat = sample(() => false)
  for (const key of ['olive', 'warm']) {
    assert.equal(grouped[key + '.coverage'], 0.5)
    assert.equal(stripes[key + '.coverage'], 0.5)
    assert.equal(grouped[key + '.patchSD'], 0.5)
    assert.equal(stripes[key + '.patchSD'], 0)
    assert.equal(grouped[key + '.components'], 1)
    assert.equal(stripes[key + '.components'], 256)
    assert.equal(stripes[key + '.localLumaRms'], 0)
  }
  assert.equal(grouped['oliveMinusWarm.meanRoughness'], 0.5)
  assert.equal(swap['oliveMinusWarm.meanRoughness'], -0.5)
  assert.ok(Math.abs(grouped['oliveMinusWarm.meanHeightMm'] - 1) < 1e-6)
  assert.equal(flat['olive.coverage'], 0)
  assert.equal(flat['olive.components'], 0)
  assert.equal(flat['olive.localLumaRms'], null)
  assert.equal(flat['oliveMinusWarm.meanHeightMm'], null)
  console.log('Coverage, grouping, conditional roughness, height units and missing class passed')
} finally {
  rmSync(dir, { recursive: true, force: true })
}
