// A known stripe with 32 or 64 cycles along its length tests localisation and period independently.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'
const dir = mkdtempSync(join(tmpdir(), 'denim-test-'))
try {
  const n = 512,
    count = n * n
  function stripe(start, cycles) {
    const buf = new Float32Array(10 * count)
    for (let y = 0; y < n; y++) {
      const v = 0.5 + 0.25 * Math.sin((2 * Math.PI * cycles * y) / n)
      for (let x = start; x < start + 25; x++) {
        const i = y * n + x
        buf.fill(v, i * 3, i * 3 + 3)
        buf[7 * count + i] = v / 1000
      }
    }
    writeFileSync(join(dir, '512-0.f32'), buf)
    execFileSync(process.execPath, [
      '--import',
      'tsx',
      fileURLToPath(new URL('./denim.mjs', import.meta.url)),
      dir,
    ])
    return JSON.parse(readFileSync(join(dir, 'denim.json'))).measured
  }
  const first = stripe(100, 32),
    shifted = stripe(164, 32),
    twice = stripe(100, 64),
    flat = stripe(100, 0)
  assert.equal(shifted.center - first.center, 64 / n)
  assert.equal(first.center, twice.center)
  for (const name of ['height', 'luma']) {
    assert.equal(first[name].peak, 32)
    assert.equal(shifted[name].peak, 32)
    assert.equal(twice[name].peak, 64)
    assert.ok(first[name].corr[15] > 0.999)
    assert.equal(first[name].clothRms, 0)
    assert.equal(first[name].bandEnergy, 1)
    assert.equal(flat[name].peak, null)
  }
  console.log('Seam translation, period, correlation, cloth isolation and flat profile passed')
} finally {
  rmSync(dir, { recursive: true, force: true })
}
