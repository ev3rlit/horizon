// Equal histograms, different directions and periods. Two signals share a single replay.
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { execFileSync } from 'node:child_process'
const root = mkdtempSync(join(tmpdir(), 'pattern-control-'))
try {
  const n = 512,
    count = n * n
  const write = (name, alt) => {
    const dir = join(root, name)
    mkdirSync(dir)
    const arr = new Float32Array(count * 10)
    for (let i = 0; i < count; i++) {
      const x = i % n,
        y = Math.floor(i / n)
      const u = Number((alt ? y : x) % 32 >= 16)
      arr.fill(u, 3 * i, 3 * i + 3)
      const period = alt ? 16 : 32
      arr[count * 7 + i] = Number(x % period >= period / 2)
    }
    writeFileSync(join(dir, '512-0.f32'), arr)
    return dir
  }
  const ref = write('ref', false),
    sample = write('sample', true)
  execFileSync(process.execPath, [
    '--import',
    'tsx',
    fileURLToPath(new URL('./pattern.mjs', import.meta.url)),
    sample,
    ref,
  ])
  const { luma, height } = JSON.parse(readFileSync(join(sample, 'pattern.json')))
  assert.equal(luma.vsReference.gradientTV, 1)
  assert.equal(height.vsReference.gradientTV, 0)
  for (const signal of [luma, height]) {
    assert.ok(signal.vsReference.powerTV > 0.99)
    assert.ok(signal.vsReference.xMAE > 0.5)
  }
  assert.ok(luma.vsReference.yMAE > 0.5 && height.vsReference.yMAE < 1e-10)
  console.log('Rotation / halved period', luma.vsReference, height.vsReference)
} finally {
  rmSync(root, { recursive: true, force: true })
}
