// One local run owns one new directory. All durable inputs remain usable outside this launcher.
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { cpus } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { manifest, writeSpec } from './spec.ts'

const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here, '../../..')
const [mode, dest] = process.argv.slice(2)
const python =
  process.env.PYTHON ||
  join(here, 'python/.venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python')
const py = (name) => join(here, 'python', name + '.py')
const quiet = { cwd: root, encoding: 'utf8' }
const call = (exe, args) => execFileSync(exe, args, { ...quiet, stdio: 'inherit' })
const node = (name, ...args) => call(process.execPath, ['--import', 'tsx', join(here, name), ...args])
// The Python commands persist their full reports in the output directory.
const config =
  mode === 'learn' && process.env.EVERLIGHT_MONITORED === '1'
    ? JSON.parse(readFileSync(0, 'utf8'))
    : undefined
// Only the monitored trainer's private host may publish world frames. Never
// give the generator, verification tools or an evaluation process this directory.
const frameDirectory = process.env.EVERLIGHT_WORLD_FRAMES
delete process.env.EVERLIGHT_WORLD_FRAMES
const run = (name, ...args) => {
  if (config && name === 'train')
    return execFileSync(python, [py(name), ...args, '--monitor-fd', '0'], {
      ...quiet,
      stdio: ['pipe', 'ignore', 'inherit'],
      input: JSON.stringify(config),
      env: frameDirectory ? { ...process.env, EVERLIGHT_WORLD_FRAMES: frameDirectory } : process.env,
    })
  return execFileSync(python, [py(name), ...args], { ...quiet, stdio: ['ignore', 'ignore', 'inherit'] })
}
const read = (file) => JSON.parse(readFileSync(file, 'utf8'))
const sha = (file) => createHash('sha256').update(readFileSync(file)).digest('hex')
if (!dest || process.argv.length !== 4 || !['learn', 'play'].includes(mode))
  throw Error('run.mjs learn|play RUN_DIRECTORY')
const out = resolve(root, dest)
const spec = join(out, 'spec')
const train = join(out, 'run')
if (mode === 'learn') {
  if (existsSync(out)) throw Error('Choose a new run directory. Previous evidence is never replaced.')
  const meta = {
    id: config?.runId ?? randomUUID(),
    ...manifest(),
    started: new Date().toISOString(),
    purpose: 'check',
    args: process.argv.slice(2),
    node: process.version,
    platform: process.platform,
    arch: process.arch,
    cpu: cpus()[0]?.model,
    python: execFileSync(python, ['--version'], quiet).trim(),
    dependencies: execFileSync(python, ['-m', 'pip', 'freeze'], quiet).trim().split('\n'),
    locks: ['package-lock.json', 'packages/hosting-grpc/package-lock.json'].map((f) => [
      f,
      sha(join(root, f)),
    ]),
  }
  if (config) {
    assert.equal(config.task, meta.task)
    assert.equal(config.specSha, meta.spec_sha256)
    assert.equal(config.spaceSha, meta.space_sha256)
  }
  mkdirSync(dirname(out), { recursive: true })
  mkdirSync(out)
  const save = (name, value) =>
    writeFileSync(join(out, name), JSON.stringify(value, null, 2) + '\n', { flag: 'wx' })
  const editor = (name, data) => {
    save('editor/' + name + '.tmp', data)
    renameSync(join(out, 'editor', name + '.tmp'), join(out, 'editor', name))
  }
  if (config) {
    mkdirSync(join(out, 'editor'))
    const { runId, attemptId, trainerId, hostId, task, spaceSha, specSha } = config
    editor('manifest.json', {
      major: 1,
      minor: 0,
      runId,
      attemptId,
      trainerId,
      hostId,
      task,
      spaceSha,
      specSha,
      role: 'train',
      modelSeed: 71,
      slots: ['A', 'B', 'C', 'D'],
      seeds: Array.from({ length: 16 }, (_, i) => 101000 + i),
    })
  }
  save('inputs.json', meta)
  try {
    console.log('1/4 · 시드 47341의 두 경기를 재생하고 중간 점수를 제외합니다.')
    run('generate')
    writeSpec(spec)
    const pair = join(out, 'pair.ndjson')
    node('record.ts', 'reference', pair)
    node('rescore.mjs', pair)
    const probes = join(out, 'probes.json')
    console.log('2/4 · 점검 입력을 만들고 네 월드에서 CPU 정책을 학습합니다.')
    node('probes.ts', probes)
    run('train', '--spec', spec, '--probes', probes, '--out', train)
    console.log('3/4 · 워커와 Python이 기록한 전이를 대조합니다.')
    const finals = join(out, 'finals.ndjson')
    node('record.ts', 'wire', join(train, 'records.ndjson'), finals)
    const report = read(join(train, 'train.json'))
    const terminal = readFileSync(finals, 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line))
    assert.deepEqual(
      terminal.map((r) => r.seed).sort((a, b) => a - b),
      Array.from({ length: 16 }, (_, i) => 101000 + i),
    )
    const rows = readFileSync(join(train, 'records.ndjson'), 'utf8')
      .trim()
      .split('\n')
      .map((v) => JSON.parse(v))
    const owners = new Map()
    const observed = []
    for (const { token, slot, request, session, event, threadId } of rows) {
      assert.equal(session, report.session)
      assert.ok(threadId > 0)
      if (!owners.has(slot)) owners.set(slot, threadId)
      assert.equal(owners.get(slot), threadId)
      if (!token.decision) continue
      const { ticks, atUs, reason, reward } = event.point
      observed.push({ ...token, request, seed: event.seed, ticks, atUs, reason, reward })
    }
    const counts = Object.values(Object.groupBy([...owners.values()], (id) => id)).map(
      (slots) => slots.length,
    )
    assert.deepEqual(counts, [2, 2])
    const order = (a, b) => a.request - b.request || a.slot.localeCompare(b.slot)
    assert.deepEqual(observed.sort(order), read(join(train, 'transitions.json')).sort(order))
    assert.deepEqual(
      [rows.length, observed.length, rows.filter((r) => r.event.tailReset).length],
      [84, 64, 4],
    )
    console.log({
      workers: Object.fromEntries(owners),
      reload: report.reload,
      substitutions: report.substitutions,
      weightChange: report.maxActionWeightChange,
    })
    console.log('4/4 · 자동 선택과 갱신 전후 정책을 점검 시드 네 개로 비교합니다.')
    const checks = ['before', 'after'].map((label) => join(out, 'check-' + label))
    for (const [i, label] of ['before', 'after'].entries()) {
      run('evaluate', '--spec', spec, '--bundle', join(train, label), '--out', checks[i])
      assert.equal(read(join(checks[i], 'evaluation.json')).bundleId, report[label])
    }
    node('evaluate.ts', 'check', join(out, 'comparison'), ...checks)
    save('completed.json', {
      id: meta.id,
      finished: new Date().toISOString(),
      report,
      workers: Object.fromEntries(owners),
      files: Object.fromEntries(
        [
          'pair.ndjson',
          'probes.json',
          'probes.json.ndjson',
          'run/records.ndjson',
          'run/records.ndjson.attempts.ndjson',
          'check-before/evaluation.json',
          'check-after/evaluation.json',
          'comparison/auto.ndjson',
          'run/transitions.json',
          'run/train.json',
          'finals.ndjson',
          'comparison/scores.json',
        ].map((f) => [f, sha(join(out, f))]),
      ),
    })
    console.log('완료 · ' + out)
  } catch (error) {
    if (config && error.status === 75 && existsSync(join(out, 'interrupted.json'))) {
      process.exitCode = 75
    } else {
      save('failed.json', { id: meta.id, failed: new Date().toISOString(), error: String(error) })
      throw error
    }
  } finally {
    if (config) {
      const files = [
        'manifest.json',
        'trainer.ndjson',
        'trainer-end.json',
        'hosts.ndjson',
        'timing.json',
      ].filter((n) => existsSync(join(out, 'editor', n)))
      const phase =
        ['completed', 'failed', 'interrupted'].find((n) => existsSync(join(out, n + '.json'))) ??
        'unknown'
      editor('end.json', {
        runId: meta.id,
        attemptId: config.attemptId,
        phase,
        files: Object.fromEntries(files.map((n) => [n, sha(join(out, 'editor', n))])),
      })
    }
  }
} else {
  const { servePlay } = await import('./proxy.mjs')
  const bundle = join(train, 'after')
  const report = read(join(out, 'completed.json')).report
  const child = spawn(python, [py('policy'), '--spec', spec, '--bundle', bundle], {
    cwd: root,
    stdio: ['ignore', 'pipe', 'inherit'],
  })
  const finished = new Promise((resolve, reject) => {
    child.once('error', reject)
    child.once('exit', (code, signal) => resolve({ code, signal }))
  })
  let web,
    closing = false
  function stop() {
    closing = true
    child.kill('SIGTERM')
  }
  process.once('SIGTERM', stop)
  process.once('SIGINT', stop)
  try {
    const lines = createInterface({ input: child.stdout })
    const ready = await Promise.race([lines[Symbol.asyncIterator]().next(), finished])
    if (!ready.value) throw Error('Policy did not start')
    const policy = JSON.parse(ready.value)
    assert.equal(policy.bundleId, report.after)
    assert.equal(policy.specSha256, manifest().spec_sha256)
    web = await servePlay({ spec, bundle, policy: policy.endpoint })
    console.log(web.origin + '/?learning=play')
    const result = await finished
    if (!closing && result.code !== 0) throw Error('Policy stopped: ' + JSON.stringify(result))
  } finally {
    await web?.close()
    stop()
    await finished
  }
}
