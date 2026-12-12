import { execFileSync } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'

// These commands run on the user's own machine. Do not silently change the
// GPU/security policy or install a browser on the user's behalf.
const native = process.argv.includes('--native')
const mac = process.argv.includes('--mac')
if (mac)
  assert.ok(
    process.platform === 'darwin' && process.arch === 'arm64',
    'Apple Silicon의 네이티브 arm64 Node.js에서 실행하세요.',
  )
if (native) {
  for (const key of ['GL', 'SOFTWARE_GPU', 'TEST_SWIFTSHADER_WEBGPU'])
    assert.notEqual(process.env[key], '1', key + ' 설정을 해제하고 실제 GPU를 사용하세요.')
  process.env.NATIVE_GPU = '1'
}
const run = (script, env = {}) => {
  console.log('\n▶', script)
  const args = script === 'test' ? ['test'] : ['run', script]
  execFileSync(process.execPath, [process.env.npm_execpath, ...args], {
    stdio: 'inherit',
    env: { ...process.env, ...env },
  })
}
for (const key of ['ASTRA_EXECUTABLE', 'OUT']) delete process.env[key]
for (const step of [
  'test',
  'test:consumer',
  'package:desktop',
  'smoke:asar',
  'test:player',
  'test:desktop',
])
  run(step)
const { binary } = JSON.parse(await readFile('artifacts/desktop.json', 'utf8'))
run('test:roundtrip', { ASTRA_EXECUTABLE: binary })
if (native) {
  for (const step of [
    'smoke:gpu',
    'test:hmr',
    'test:latency',
    'test:lifetime',
    'test:incremental',
    'test:precision',
    'test:depth',
    'test:origin',
    'test:capture',
    'profile',
  ])
    run(step)
  const profile = JSON.parse(await readFile('artifacts/profile/results.json', 'utf8'))
  assert.equal(profile.device.api, 'WebGPU')
  if (mac) assert.match(profile.device.name, /apple/i, 'Apple GPU 여부를 진단값에서 확인할 수 없습니다.')
  for (const sample of profile.results.filter((s) => s.variant === 'base')) {
    const { frame } = sample.summary
    const applies = sample.width === 1920 && sample.height === 800
    console.log(
      sample.id,
      sample.width + '×' + sample.height,
      'p50',
      frame.p50.toFixed(2),
      'p95',
      frame.p95.toFixed(2),
      'ms',
      applies ? (frame.p95 <= 33.3 ? 'p95 목표 이내' : 'p95 목표 초과') : '다른 해상도',
    )
  }
}
console.log('검사 완료 · artifacts 폴더의 JSON과 PNG를 검토하세요.')
