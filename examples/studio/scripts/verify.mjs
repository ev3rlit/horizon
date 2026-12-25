import { execFileSync } from 'node:child_process'
import { readFile, mkdir, writeFile } from 'node:fs/promises'
import assert from 'node:assert/strict'

// These commands run on the user's own machine. Do not silently change the
// GPU/security policy or install a browser on the user's behalf.
const native = process.argv.includes('--native')
const software = process.argv.includes('--software')
const mac = process.argv.includes('--mac')
if (mac)
  assert.ok(
    process.platform === 'darwin' && process.arch === 'arm64',
    'Apple Silicon의 네이티브 arm64 Node.js에서 실행하세요.',
  )
if (software) {
  assert.ok(
    !native && process.env.NATIVE_GPU !== '1' && process.env.TEST_SWIFTSHADER_WEBGPU !== '1',
    '소프트웨어 검사는 독립된 WebGL 2 환경에서 실행하세요.',
  )
  process.env.SOFTWARE_GPU = '1'
  process.env.GL = '1'
}
if (native) {
  for (const key of ['GL', 'SOFTWARE_GPU', 'TEST_SWIFTSHADER_WEBGPU'])
    assert.notEqual(process.env[key], '1', key + ' 설정을 해제하고 실제 GPU를 사용하세요.')
  process.env.NATIVE_GPU = '1'
}
const { version } = JSON.parse(await readFile('package.json', 'utf8'))
const record = {
  version,
  platform: process.platform,
  arch: process.arch,
  node: process.version,
  suite: mac ? 'mac' : native ? 'native' : software ? 'software' : 'desktop',
  softwareRequested: process.env.SOFTWARE_GPU === '1',
  steps: [],
  passed: false,
}
await mkdir('artifacts', { recursive: true })
const save = () => writeFile('artifacts/verification.json', JSON.stringify(record, null, 2) + '\n')
const studio = ['--prefix', 'examples/studio']
const engine = ['test', 'test:consumer', 'package:desktop']
const run = async (script, env = {}, at = engine.includes(script) ? [] : studio) => {
  console.log('\n▶', script)
  const args = [...at, 'run', script]
  const step = { script, passed: false }
  record.steps.push(step)
  const start = performance.now()
  try {
    execFileSync(process.execPath, [process.env.npm_execpath, ...args], {
      stdio: 'inherit',
      env: { ...process.env, ...env },
    })
    step.passed = true
  } finally {
    step.elapsedMs = Math.round(performance.now() - start)
    await save()
  }
}
for (const key of ['EVERLIGHT_EXECUTABLE', 'OUT']) delete process.env[key]
await run('test', {}, studio)
for (const step of [
  'test',
  'test:consumer',
  'package:desktop',
  'smoke:asar',
  'test:player',
  'test:desktop',
])
  await run(step)
const { binary } = JSON.parse(await readFile('artifacts/desktop.json', 'utf8'))
await run('test:roundtrip', { EVERLIGHT_EXECUTABLE: binary })
await run('test:generation-edits', { EVERLIGHT_EXECUTABLE: binary })
await run('test:field', { EVERLIGHT_EXECUTABLE: binary })
await run('test:swatch', { EVERLIGHT_EXECUTABLE: binary })
await run('test:map', { EVERLIGHT_EXECUTABLE: binary })
if (native || software) {
  if (native) await run('smoke:gpu')
  if (software) await run('test:loss')
  for (const step of [
    'test:report',
    'atlas',
    'test:atlas',
    'test:hmr',
    'test:latency',
    'test:lifetime',
    'test:incremental',
    'test:pigments',
    'test:sky-views',
    'test:mist',
    'test:precision',
    'test:depth',
    'test:origin',
    'test:capture',
  ])
    await run(step)
}
if (native) {
  await run('profile', {
    WORLDS: process.env.WORLDS ?? '00-rime,01-boreal,03-krossa,04-stokksnes,05-landmannalaugar',
    CASES:
      process.env.CASES ??
      'base,half,volume-off,air-off,shadows-off,instances-half,contact-off,reflection-off,shore-off,bloom-off,cells-192',
  })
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
record.passed = true
await save()
console.log('검사 완료 · artifacts 폴더의 JSON과 PNG를 검토하세요.')
