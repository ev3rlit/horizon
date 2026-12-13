// Reuse the normal profiling host and its adapter checks. This native
// run is deliberately separate from the large regression test suite.
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
const webgl = process.argv.includes('--webgl')
assert.ok(
  process.argv.slice(2).every((s) => s === '--webgl'),
  '지원하는 옵션은 --webgl 입니다.',
)
for (const key of ['SOFTWARE_GPU', 'TEST_SWIFTSHADER_WEBGPU'])
  assert.notEqual(process.env[key], '1', key + ' 설정을 해제하고 실기 검사를 실행하세요.')
const env = {
  ...process.env,
  NATIVE_GPU: '1',
  GL: webgl ? '1' : '0',
  STANDARD_DEPTH: '0',
  OUT: process.env.OUT ?? 'artifacts/range-device',
  WIDTH: '1920',
  HEIGHT: '800',
  FRAMES: '817',
  STRIDE: '1',
  FIRST: '0',
  WARMUP: '12',
  QUERIES: '12',
  WORLDS: '06-skye,07-wadi-rum',
  CASES: 'native,base,draft',
}
const run = (path) => execFileSync(process.execPath, [path, '--ranges'], { stdio: 'inherit', env })
run('tests/profile.mjs')
const { results, device } = JSON.parse(await readFile(join(env.OUT, 'results.json'), 'utf8'))
assert.equal(device.api, webgl ? 'WebGL 2' : 'WebGPU')
assert.equal(results.length, 6)
const resolutions = { native: 1, base: 0.75, draft: 0.5 }
for (const result of results) {
  assert.equal(result.intervals.length, 817)
  assert.equal(result.render.resolution, resolutions[result.variant])
  assert.equal(result.render.bloom, 0)
}
run('scripts/profile-summary.mjs')
console.log(join(env.OUT, 'summary.ko.md'))
