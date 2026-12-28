// 04 only. Invoking without --measure never starts training.
import { selectRun, tile, trainingLayout } from './canvas.mjs'
import assert from 'node:assert/strict'
import { execFile, execFileSync, fork } from 'node:child_process'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { cpus, platform, release } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { promisify } from 'node:util'
import { compareRuns } from './records-equivalence.mjs'

const source = resolve(
  import.meta.dirname,
  '../../../../docs/features/reinforcement-learning-editor/contract.ko.md',
)
const plans = [...readFileSync(source, 'utf8').matchAll(/^```json\n([\s\S]*?)^```/gm)]
const plan = JSON.parse(plans[1][1])
const sequence = [...plan.warmup, ...plan.pairs.join('')]
const read = (file) => JSON.parse(readFileSync(file, 'utf8'))
const lines = (file) =>
  readFileSync(file, 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line))
const save = (file, value) => writeFileSync(file, JSON.stringify(value, null, 2) + '\n', { flag: 'wx' })
const hash = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex')

function collection(t) {
  assert.equal(t.buffered, 64)
  assert.equal(t.rows.length, 16)
  const ns = t.rows.reduce((total, row, i) => {
    assert.equal(row.rowIndex, i)
    assert(row.elapsedNs > row.resetNs && row.resetNs >= 0)
    return total + row.elapsedNs - row.resetNs
  }, 0)
  assert.equal(t.collectionNs, ns)
  assert.equal(
    t.resetNs,
    t.rows.reduce((sum, row) => sum + row.resetNs, 0),
  )
  return { collectionNs: ns, perSecond: (1e9 * t.buffered) / ns }
}

function pairs(trials) {
  assert.deepEqual(
    trials.map((t) => t.mode),
    sequence,
  )
  assert.equal(new Set(trials.map((t) => t.runId)).size, sequence.length)
  for (const t of trials) {
    assert.equal(t.behavior, trials[0].behavior, 'different game or policy output')
    assert.equal(t.environment, trials[0].environment, 'different runtime or inputs')
  }
  const out = { N: [], S: [] }
  for (let i = plan.warmup.length; i < trials.length; i += 2) {
    const [base, watch] =
      trials[i].mode === 'B' ? [trials[i], trials[i + 1]] : [trials[i + 1], trials[i]]
    assert.equal(base.mode, 'B')
    // Both sides contain 64 transitions. Avoid cancellation near the 5% cutoff.
    const drop = (100 * (watch.collectionNs - base.collectionNs)) / watch.collectionNs
    out[watch.mode].push({ base: base.runId, watch: watch.runId, drop })
  }
  for (const mode of ['N', 'S']) {
    const samples = out[mode]
    assert.equal(samples.length, 5)
    const [min, , median, , max] = samples.map((p) => p.drop).sort((a, b) => a - b)
    out[mode] = { samples, min, median, max, withinLimit: median <= plan.maxDropPercent }
  }
  return out
}

function check() {
  const rows = Array.from({ length: 16 }, (_, rowIndex) => ({ rowIndex, elapsedNs: 1000, resetNs: 50 }))
  const sample = { rows, buffered: 64, collectionNs: 15200, resetNs: 800 }
  assert.equal(collection(sample).collectionNs, 15200)
  assert.throws(() => collection({ ...sample, buffered: 60 }))
  let n = 0,
    s = 0
  const trials = sequence.map((mode, i) => ({
    mode,
    runId: String(i),
    behavior: 'same',
    environment: 'same',
    collectionNs:
      mode === 'B' || i < 3
        ? 950
        : mode === 'N'
          ? [1000, 800, 1250, 1050, 950][n++]
          : [1200, 1050, 950, 1050, 800][s++],
  }))
  const result = pairs(trials)
  assert.equal(result.N.median, 5)
  assert(result.N.withinLimit && result.N.min < 0 && !result.S.withinLimit)
  assert.throws(() => pairs(trials.slice(1)))
  assert.throws(() => pairs([...trials.slice(0, -1), { ...trials.at(-1), behavior: 'changed' }]))
  assert.throws(() => pairs([...trials.slice(0, -1), { ...trials.at(-1), runId: '0' }]))
  console.log('Dry check only', sequence.join(' '), '· timings, paired medians, rejection cases passed')
}

async function slowViewer(origin) {
  const { WebSocket } = await import('ws')
  const session = await fetch(origin + '/rl/v1/session')
  assert.equal(session.status, 200)
  const socket = new WebSocket(origin.replace('http:', 'ws:') + '/rl/v1/summary', {
    origin,
    headers: { cookie: session.headers.get('set-cookie').split(';')[0] },
  })
  const trace = []
  let timer
  socket.on('message', (raw) => {
    const { epoch, seq, skipped } = JSON.parse(raw)
    const row = { seq, skipped, received: performance.now() }
    trace.push(row)
    timer = setTimeout(() => {
      if (socket.readyState !== WebSocket.OPEN) return
      row.ack = performance.now()
      socket.send(JSON.stringify({ type: 'ack', epoch, seq }))
    }, plan.slowAckMs)
  })
  await once(socket, 'open')
  socket.send(
    JSON.stringify({ type: 'subscribe', major: 1, minMinor: 0, maxMinor: 0, required: ['liveSummary'] }),
  )
  return {
    trace,
    close() {
      clearTimeout(timer)
      socket.terminate()
    },
  }
}

function sampleMemory() {
  const peaks = new Map()
  let running,
    samples = 0,
    error,
    missed = 0
  async function take() {
    const { stdout } = await promisify(execFile)('ps', ['-axo', 'pid=,ppid=,rss=,comm='], {
      maxBuffer: 8388608,
    })
    const rows = stdout
      .trim()
      .split('\n')
      .map((s) => s.trim().match(/^(\d+)\s+(\d+)\s+(\d+)\s+(.+)$/))
      .filter(Boolean)
    const tree = new Set([String(process.pid)])
    for (let added = true; added;) {
      added = false
      for (const [, pid, parent] of rows)
        if (tree.has(parent) && !tree.has(pid)) {
          tree.add(pid)
          added = true
        }
    }
    for (const [, pid, , rss, command] of rows) {
      if (!tree.has(pid) || basename(command) === 'ps') continue
      const entry = peaks.get(pid)
      if (!entry || entry.rssKiB < Number(rss))
        peaks.set(pid, { name: basename(command), rssKiB: Number(rss) })
    }
    samples++
  }
  const timer = setInterval(() => {
    if (running) {
      missed++
      return
    }
    running = take()
      .catch((e) => {
        error = e
      })
      .finally(() => {
        running = undefined
      })
  }, 100)
  return async () => {
    clearInterval(timer)
    await running
    if (error) throw error
    assert(samples && peaks.has(String(process.pid)))
    return { samples, missed, peakByPid: Object.fromEntries(peaks) }
  }
}

function verify(folder, mode) {
  const file = (name) => join(folder, name)
  const log = lines(file('run/records.ndjson'))
  const info = read(file('inputs.json'))
  const report = read(file('run/train.json'))
  const timing = read(file('editor/timing.json'))
  const end = read(file('editor/trainer-end.json'))
  const drain = lines(file('editor/hosts.ndjson')).at(-1)
  assert.equal(drain.kind, 'closed')
  for (const field of ['rooms', 'workers', 'leases', 'sessions', 'outstanding', 'traceErrors'])
    assert.equal(drain[field], 0)
  assert.equal(report.modelSeed, plan.modelSeed)
  assert.equal(log.length, 84)
  assert.equal(new Set(log.map((r) => JSON.stringify(r.token))).size, 84)
  assert.equal(new Set(log.map((r) => r.address.worker)).size, plan.workers)
  assert.equal(end.updates, 1)
  assert.equal(end.phase, 'finished')
  assert.deepEqual(end.applied, [])
  if (mode === 'B') assert(!existsSync(file('editor/trainer.ndjson')))
  else {
    assert.deepEqual(end.gaps, [])
    assert.equal(end.lastProduced, end.ackThrough)
    assert.equal(end.lastProduced, end.retained)
    assert.equal(end.writerClosed, true)
  }
  const rows = log
    .sort((a, b) => a.request - b.request || a.slot.localeCompare(b.slot))
    .map((r) => ({
      token: r.token,
      previous: r.previous,
      seed: r.event.seed,
      action: r.event.action,
      point: r.event.point,
      party: r.event.party,
      verdict: r.event.verdict,
    }))
  const answers = ['before', 'after'].map((label) => read(file('run/' + label + '/probes.json')))
  const { node, python, dependencies, locks, space_sha256, spec_sha256, cpu, task } = info
  return {
    ...collection(timing),
    timing,
    end,
    behavior: hash({ rows, answers }),
    environment: hash({
      node,
      python,
      dependencies,
      locks,
      space_sha256,
      spec_sha256,
      cpu,
      task,
      schedule: report.schedule,
    }),
  }
}

async function trial(base, mode) {
  const { serve } = await import('../../scripts/rl/server.mjs')
  const service = await serve({ base, timingOnly: mode === 'B' })
  let browser, page, slow
  try {
    if (mode !== 'B') {
      const { chromium } = await import('playwright')
      browser = await chromium.launch({ channel: 'chrome' })
      page = await browser.newPage({
        viewport: { width: plan.viewport[0], height: plan.viewport[1] },
        deviceScaleFactor: plan.deviceScaleFactor,
      })
      page.setDefaultTimeout(60000)
      await page.goto(service.origin + '/')
      await trainingLayout(page, true)
      if (mode === 'S') slow = await slowViewer(service.origin)
    }
    const stopSampling = sampleMemory()
    let memory, run
    try {
      const { runId } = service.runs.command({
        commandId: 'trial',
        op: 'start',
        expectedRevision: 0,
        preset: 'spellimals-smoke',
      })
      run = service.runs.runs.get(runId)
      if (page) {
        await selectRun(page, runId)
        assert.equal(run.steps, 0, 'tab attached late')
        await page.locator('[data-testid=rl-panel-1][data-rl-slot=A]').waitFor({ timeout: 120000 })
        assert.equal(
          await tile(page, 'decisions')
            .getByRole('button', { name: '슬롯 최신 추적' })
            .getAttribute('aria-pressed'),
          'true',
        )
        assert(run.buffered < 64, 'tab missed the rollout')
      }
      while (service.runs.busy) await wait(100)
      assert.equal(run.phase, 'completed')
    } finally {
      memory = await stopSampling()
    }
    if (mode === 'S')
      assert(
        slow.trace.some((frame) => frame.skipped > 0) && service.stats.coalesced > 0,
        'no slow client pressure',
      )
    if (page) {
      await tile(page, 'decisions').locator('[data-rl-index="63"]').waitFor()
      const last = run.reports
        .get(run.version)
        .rows.filter((r) => r.slot === 'A' && r.decision > 0)
        .at(-1)
      await page.waitForFunction(
        (key) =>
          ['hand', 'replay'].every((name, i) => {
            const panel = document.querySelector(
              '[data-rl-kind="rl-' + name + '"] [data-testid="rl-panel-' + i + '"]',
            )
            return panel?.getAttribute('data-rl-key') === key && panel.hasAttribute('data-rl-painted')
          }),
        last.key,
      )
    }
    return {
      mode,
      runId: run.id,
      browser: browser?.version(),
      memory,
      summary: service.stats,
      slow: slow?.trace,
      ...verify(run.folder, mode),
    }
  } finally {
    slow?.close()
    await browser?.close()
    while (service.runs.busy) await wait(100)
    await service.close()
  }
}

async function measure(directory) {
  const base = resolve(directory)
  mkdirSync(base)
  const version = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
  save(join(base, 'plan.json'), {
    plan,
    version,
    sequence,
    cpu: cpus()[0].model,
    os: platform(),
    release: release(),
  })
  const results = []
  let baseline
  for (const mode of sequence) {
    const dest = join(base, String(results.length).padStart(2, '0') + '-' + mode)
    mkdirSync(dest)
    console.log(basename(dest))
    try {
      // Fresh manager, browser, worker tree and Python on every leg.
      const child = fork(import.meta.filename, ['--leg', dest, mode], { stdio: 'inherit' })
      const [code] = await once(child, 'exit')
      assert.equal(code, 0, 'trial process failed')
      const result = read(join(dest, 'trial.json'))
      const folder = join(dest, 'jobs', result.runId)
      baseline ??= folder
      const equality = compareRuns(baseline, folder)
      save(join(dest, 'equivalence.json'), equality)
      results.push(result)
    } catch (error) {
      save(join(dest, 'invalid.json'), { reason: error.message })
      throw error
    }
  }
  assert.equal(new Set(results.map((r) => r.browser).filter(Boolean)).size, 1)
  const result = pairs(results)
  save(join(base, 'pairs.json'), result)
  console.log(result)
}

if (process.send && process.argv.length === 5 && process.argv[2] === '--leg') {
  const [dest, mode] = process.argv.slice(3)
  assert(plan.warmup.includes(mode))
  const result = await trial(dest, mode)
  save(join(dest, 'trial.json'), result)
} else if (process.argv.length === 3 && process.argv[2] === '--check') check()
else if (process.argv.length === 4 && process.argv[2] === '--measure') await measure(process.argv[3])
else throw Error('Pass --check for dry validation or --measure NEW_DIRECTORY for the 04 trial series')
