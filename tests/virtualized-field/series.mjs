// From the root: node tests/virtualized-field/series.mjs base|c1|c2|c3.
// One hardware job at a time. Resume only missing steps of the same source revision.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { execFileSync, spawnSync } from 'node:child_process'
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { residency } from './residency-probe.mjs'
import { isC, verifyFixtures } from './protocol.mjs'
const series = process.argv[2]
assert.match(series, /^(base|c[123])$/)
const dest = 'artifacts/virtualized-field/04/' + series
const read = (p) => JSON.parse(readFileSync(p, 'utf8'))
const write = (p, data) => writeFileSync(p, JSON.stringify(data) + '\n', { flag: 'wx' })
const sha = (p) => createHash('sha256').update(readFileSync(p)).digest('hex')
const root = 'tests/virtualized-field/'
const cases = 'docs/features/virtualized-field/acceptance.cases.json'
const git = (...args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 8 << 20 }).trim()
function revision() {
  const paths = git(
    'ls-files',
    '--cached',
    '--others',
    '--exclude-standard',
    '--',
    'packages/engine/src',
    'packages/rendering/src',
    'packages/rendering/tools',
    'tsconfig.json',
    'package-lock.json',
    'package.json',
    cases,
  )
    .split('\n')
    .sort()
  const fixtures = [
    'browser.entry.mjs',
    'browser.mjs',
    'device-probe.mjs',
    'replay.mjs',
    'residency-probe.mjs',
    'residency-worker.ts',
    'series.mjs',
    'transfer-fixture.ts',
    'verify-gpu.mjs',
    'worker.ts',
  ].map((name) => root + name)
  const entries = (files) => Object.fromEntries(files.map((p) => [p, sha(p)]))
  return {
    base: git('rev-parse', 'HEAD'),
    node: process.version,
    fixtures: entries(fixtures),
    ...(isC(series) && {
      checks: entries([
        ...tests,
        root + 'protocol.mjs',
        root + 'delta.mjs',
        root + 'delta-cpu.mjs',
        root + 'delta-gpu.mjs',
        root + 'delta-gpu.entry.mjs',
        root + 'score.mjs',
        root + 'evidence.mjs',
        'docs/features/virtualized-field/evidence/04/protocol.json',
      ]),
    }),
    inputs: entries(paths),
  }
}
function runOnce(dir, name, args) {
  const out = join(dir, name + '.log')
  const done = join(dir, name + '.ok.json')
  if (existsSync(done)) {
    const status = read(done)
    assert.equal(status.sha256, sha(out))
    assert.deepEqual(status.args, args)
    return out
  }
  console.log(new Date().toISOString(), dir, name)
  const fd = openSync(out, 'w')
  const err = openSync(join(dir, name + '.stderr.log'), 'a')
  let result
  try {
    result = spawnSync(process.execPath, args, { stdio: ['ignore', fd, err] })
  } finally {
    closeSync(fd)
    closeSync(err)
  }
  if (result.status !== 0) throw Error(name + ' failed (' + result.status + '). Inspect ' + dir)
  write(done, { args, sha256: sha(out), at: new Date().toISOString() })
  return out
}
const tests = [root, 'packages/rendering/tests/virtualized-field/'].flatMap((folder) =>
  readdirSync(folder)
    .filter((f) => f.endsWith('.test.ts'))
    .sort()
    .map((f) => folder + f),
)
mkdirSync(dest, { recursive: true })
const current = revision()
const meta = join(dest, 'manifest.json')
if (existsSync(meta)) assert.deepEqual(read(meta), current, 'Cannot combine revisions')
else {
  if (series !== 'base') {
    const baseline = read('artifacts/virtualized-field/04/base/manifest.json')
    verifyFixtures(series, baseline.fixtures, current.fixtures)
    assert.equal(current.inputs[cases], baseline.inputs[cases])
    assert.equal(current.base, baseline.base)
    assert.equal(current.node, baseline.node)
    assert.ok(existsSync('artifacts/virtualized-field/04/base/5/completed.json'))
    const previous = Number(series[1]) - 1
    if (previous) assert.ok(existsSync('artifacts/virtualized-field/04/c' + previous + '/manifest.json'))
  }
  write(meta, current)
}
for (let run = 1; run <= 5; run++) {
  const dir = join(dest, String(run))
  mkdirSync(dir, { recursive: true })
  const marker = join(dir, 'completed.json')
  if (existsSync(marker)) continue
  const replayArgs = ['--import', 'tsx', root + 'replay.mjs', '--series', series, '--run', String(run)]
  const browser = (api, measure = false) =>
    read(
      runOnce(dir, api + (measure ? '-timing' : '-quality'), [
        root + 'browser.mjs',
        api,
        ...(measure ? ['--measure'] : []),
      ]),
    ).root
  const test = runOnce(dir, 'acceptance', [
    '--import',
    'tsx',
    '--test',
    '--test-concurrency=2',
    ...tests,
  ])
  const log = readFileSync(test, 'utf8')
  const passed = Number(log.match(/^# pass (\d+)$/m)?.[1])
  assert.ok(passed >= (isC(series) ? 66 : 48) && /^# fail 0$/m.test(log) && /^# skipped 0$/m.test(log))
  const replay = read(runOnce(dir, 'replay', replayArgs))
  const offline = read(runOnce(dir, 'offline', ['--import', 'tsx', root + 'browser.mjs', 'offline']))
  const paths = [browser('webgpu'), browser('webgl2'), browser('webgpu', true), browser('webgl2', true)]
  const gpu = read(runOnce(dir, 'hardware', [root + 'verify-gpu.mjs', ...paths]))
  assert.equal(gpu.referenceProfile, true)
  const memoryFile = join(dir, 'residency.json')
  const trace = runOnce(dir, 'trace', [
    '--expose-gc',
    '--trace-gc-nvp',
    ...replayArgs,
    '--residency',
    '--output',
    memoryFile,
  ])
  const memory = read(memoryFile)
  const peaks = residency(readFileSync(trace, 'utf8'), memory)
  assert.deepEqual(memory.inputSha256, replay.inputSha256)
  for (const path of ['cpu', 'worker'])
    for (const key of ['stateSha256', 'displaySha256'])
      assert.equal(memory[path][key], replay[path][key])
  for (const file of [...paths, offline.root]) assert.ok(existsSync(file + '/report.json'))
  assert.deepEqual(current, revision(), 'Engine or fixtures changed within a series')
  const outputs = [
    test,
    trace,
    memoryFile,
    ...['replay', 'offline', 'hardware'].map((k) => join(dir, k + '.log')),
    ...[...paths, offline.root].flatMap((path) =>
      readdirSync(path)
        .sort()
        .map((k) => join(path, k)),
    ),
  ]
  write(marker, {
    series,
    run,
    passed,
    peaks,
    paths,
    files: Object.fromEntries(outputs.map((p) => [p, sha(p)])),
  })
  console.log(
    'Completed',
    series,
    run,
    'p95 ms',
    [
      replay.cpu.frameMs.p95,
      replay.worker.frameMs.p95,
      replay.cpu.framesWithTransportMs.p95,
      gpu.webgpu.measure.p95,
      gpu.webgl2.measure.p95,
      replay.scale[0].stepMs.p95,
    ]
      .map((n) => n.toFixed(3))
      .join(' '),
    'bytes',
    peaks.cpu.bytes,
    peaks.worker.bytes,
  )
}
