// Offline regression checks. Only disposable copies of the first trial are changed.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { cpSync, mkdtempDisposableSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const archive = fileURLToPath(new URL('./b03/', import.meta.url))
const checker = fileURLToPath(new URL('./b03-check.mjs', import.meta.url))
function check(root, length) {
  const result = spawnSync(process.execPath, ['--import', 'tsx', checker, root, String(length)], {
    encoding: 'utf8',
    timeout: 30_000,
  })
  if (result.error) throw result.error
  return result
}

test('B03: reproduce the four saved WebGL 2 and WebGPU screen comparisons', () => {
  const { stdout, stderr, status } = check(archive, 4)
  assert.equal(status, 0, stderr)
  const pairs = stdout
    .split('\n')
    .filter((s) => s.startsWith('{"seed":'))
    .map(JSON.parse)
  assert.deepEqual(
    pairs.map(({ seed, pose, pixels, rgb, linearMismatches }) => [
      seed,
      pose,
      pixels,
      rgb.count,
      rgb.max,
      linearMismatches,
    ]),
    [
      [42, 0, 5, 1280 * 720 * 3, 1, 0],
      [42, 1, 9, 1280 * 720 * 3, 1, 0],
      [43, 0, 5, 1280 * 720 * 3, 1, 0],
      [43, 1, 9, 1280 * 720 * 3, 1, 0],
    ],
  )
})

test('B03: reject a stale revision, missing row, wrong owner, hidden point or swapped capture', (t) => {
  const temp = mkdtempDisposableSync(join(tmpdir(), 'b03-check-'))
  t.after(() => temp.remove())
  const folder = join(temp.path, 'webgl2-42')
  cpSync(join(archive, 'webgl2-42'), folder, { recursive: true })
  const path = join(folder, 'report.json')
  const raw = readFileSync(path, 'utf8')
  const control = check(temp.path, 1)
  assert.equal(control.status, 0, control.stderr)
  for (const change of [
    (frame) => frame.revision--,
    (frame) => frame.rows.pop(),
    (frame) => frame.rows[0].identity[0]++,
    (frame) => (frame.rows[0].depth += 0.01),
    (frame, trial) => (frame.sha256 = trial.frames[0].sha256),
  ]) {
    const trial = JSON.parse(raw)
    change(trial.frames[1], trial)
    writeFileSync(path, JSON.stringify(trial))
    const result = check(temp.path, 1)
    assert.equal(result.status, 1, String(change))
    assert.match(result.stderr, /ERR_ASSERTION/)
  }
})
