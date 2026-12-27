import { Worker } from 'node:worker_threads'
import { spawn } from 'node:child_process'
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { manifest } from '../../../../examples/spellimals/learning/spec.ts'
import { createMonitor } from './monitor.mjs'
import { catalog, readRange } from '../../../../desktop/rl-records.cjs'

const root = fileURLToPath(new URL('../../../../', import.meta.url))
const uid = /^[a-zA-Z0-9-]{1,80}$/
export const fail = (status, message) => {
  throw Object.assign(Error(message), { status })
}
const active = new Set(['starting', 'running', 'paused', 'stopping', 'checking'])
const exact = (o, fields) => Object.keys(o).sort().join(',') === fields.split(' ').sort().join(',')
const read = (file) => JSON.parse(readFileSync(file, 'utf8'))
const label = { completed: 'completed.json', interrupted: 'interrupted.json', failed: 'failed.json' }
export function registry({ base, changed, timingOnly = false }) {
  const runs = new Map(),
    requests = new Map()
  const jobs = join(base, 'jobs')
  mkdirSync(jobs, { recursive: true, mode: 0o700 })
  const ledger = join(base, 'commands.ndjson')
  if (existsSync(ledger))
    for (const line of readFileSync(ledger, 'utf8').trim().split('\n')) {
      if (line) {
        const row = JSON.parse(line)
        requests.set(row.commandId, row)
      }
    }
  let revision = 0
  function record(item, status, boundary) {
    const entry = { ...item, status, boundary }
    appendFileSync(ledger, JSON.stringify(entry) + '\n', { mode: 0o600, flush: true })
    requests.set(item.commandId, entry)
    return entry
  }
  function create(id, attemptId, folder, phase, hostId) {
    const run = {
      id,
      attemptId,
      folder,
      phase,
      hostId,
      version: 0,
      revision: 0,
      steps: 0,
      buffered: 0,
      updates: 0,
      reports: new Map(),
      sourceRef: randomUUID(),
      slots: [],
    }
    runs.set(id, run)
    return run
  }
  function watch(run) {
    const { id, attemptId, hostId, folder, sourceRef } = run
    const worker = (run.worker = new Worker(new URL('./index-worker.mjs', import.meta.url), {
      workerData: { id, attemptId, hostId, folder, sourceRef },
    }))
    worker.on('error', (error) => {
      console.error('record worker', error.message)
      run.error = '기록 검사기 오류'
      changed()
    })
    worker.on('message', ({ report, error, generation, invalidate }) => {
      if (invalidate) {
        run.reports.clear()
        run.generation = generation
        run.steps = 0
        run.slots = []
        changed()
      }
      if (error) {
        if (error !== 'waiting' && !run.error) {
          run.error = '기록 변경 또는 검사 중'
          changed()
        }
        return
      }
      if (run.error === '기록 변경 또는 검사 중') delete run.error
      if (run.generation !== generation) run.reports.clear()
      run.generation = generation
      run.steps = report.counts.steps
      const slots = new Map()
      for (const row of report.rows) {
        if (!row.event.tailReset)
          slots.set(row.slot, {
            slot: row.slot,
            generation: row.generation,
            decision: row.decision,
            worker: row.worker,
          })
      }
      run.slots = Array.from(slots.values())
      run.reports.set(++run.version, report)
      if (run.reports.size > 3) run.reports.delete(run.reports.keys().next().value)
      changed()
    })
  }
  async function attach(folder) {
    const files = await catalog(folder)
    const f = files.get('inputs.json')
    if (!f || f.st.size > 65536) throw Error('Choose a run directory with inputs.json')
    const { id } = JSON.parse(await readRange(f, 0, f.st.size))
    if (typeof id !== 'string' || !uid.test(id) || runs.has(id) || runs.size >= 32)
      throw Error('Invalid or duplicate run')
    const run = create(id, 'legacy', folder, 'attached', 'legacy')
    watch(run)
    changed()
    return id
  }
  // Recover request decisions without ever spawning a second trainer on restart.
  for (const entry of requests.values()) {
    if (entry.op !== 'start') continue
    revision++
    const folder = join(jobs, entry.runId)
    if (!existsSync(join(folder, 'inputs.json')) || runs.size >= 32) continue
    const phase = Object.keys(label).find((k) => existsSync(join(folder, label[k]))) ?? 'unknown'
    const run = create(entry.runId, entry.attemptId, folder, phase)
    watch(run)
  }
  function publicRuns(owner) {
    return Array.from(runs.values(), (r) => ({
      id: r.id,
      attemptId: r.attemptId,
      phase: r.phase,
      revision: r.revision,
      steps: r.steps,
      slots: r.slots,
      buffered: r.buffered,
      updates: r.updates,
      version: r.reports.size ? r.version : 0,
      generation: r.generation,
      canControl: !!(owner && r.monitor?.connected && ['running', 'paused'].includes(r.phase)),
      pending: r.pending?.op,
      error: r.error,
    })).reverse()
  }
  async function launch(run, entry) {
    const { task, space_sha256: spaceSha, spec_sha256: specSha } = manifest()
    const finish = (item, status, state) => {
      const boundary = state && {
        revision: state.revision,
        phase: state.phase,
        row: state.lastBufferedRow,
        update: state.lastSuccessfulUpdate,
      }
      record(item, status, boundary)
      run.pending = undefined
      changed()
    }
    const update = (state) => {
      if (state.revision < run.revision || !active.has(run.phase)) return
      run.revision = state.revision
      run.phase = ['finished', 'failed'].includes(state.phase) ? 'checking' : state.phase
      if (run.phase === 'running' && run.pending?.op === 'start') finish(entry, 'applied', state)
      if (run.pending && run.pending.op !== 'start') run.monitor?.query(run.pending.commandId)
      changed()
    }
    const monitor = (run.monitor = await createMonitor({
      runId: run.id,
      attemptId: run.attemptId,
      hostId: run.hostId,
      task,
      spaceSha,
      specSha,
      onState: update,
      onReceipt: (r) => {
        if (r.commandId !== run.pending?.commandId || r.status === 'accepted') return
        if (r.status === 'unknown') {
          run.monitor.command(run.pending)
          return
        }
        finish(run.pending, r.status, r)
        update(r)
      },
      onEvent: (event) => {
        if (event.kind === 'Buffered') run.buffered += 4
        if (event.kind === 'UpdateSucceeded') run.updates++
        changed()
      },
      onDisconnect: () => changed(),
    }))
    const child = (run.child = spawn(
      process.execPath,
      ['--import', 'tsx', 'examples/spellimals/learning/run.mjs', 'learn', run.folder],
      {
        cwd: root,
        env: { ...process.env, EVERLIGHT_MONITORED: '1' },
        stdio: ['pipe', 'ignore', 'inherit'],
        detached: process.platform !== 'win32',
      },
    ))
    child.stdin.on('error', () => {})
    child.stdin.end(JSON.stringify({ ...monitor.config, timingOnly }))
    watch(run)
    const code = await new Promise((resolve, reject) => {
      child.once('error', reject)
      child.once('exit', resolve)
    })
    run.child = undefined
    await monitor.close()
    // A killed Python child can strand its private host. Only signal this job's own process group.
    if (code !== 0 && process.platform !== 'win32' && child.pid) {
      try {
        process.kill(-child.pid, 'SIGTERM')
      } catch (e) {
        if (e.code !== 'ESRCH') throw e
      }
    }
    const phase = code === 0 ? 'completed' : code === 75 ? 'interrupted' : 'failed'
    run.phase = existsSync(join(run.folder, label[phase])) ? 'checking' : 'failed'
    if (run.phase === 'checking') {
      const path = join(run.folder, 'editor/end.json')
      if (existsSync(path) && read(path).phase === phase) run.phase = phase
      else run.phase = 'failed'
    }
    if (run.pending)
      finish(
        run.pending,
        run.phase === 'completed' ? (run.pending.op === 'start' ? 'applied' : 'expired') : 'failed',
      )
    changed()
  }
  function command(body) {
    if (
      !body ||
      typeof body !== 'object' ||
      typeof body.commandId !== 'string' ||
      !uid.test(body.commandId) ||
      !Number.isSafeInteger(body.expectedRevision)
    )
      fail(400, 'invalid')
    const start = body.op === 'start'
    if (
      !exact(
        body,
        start ? 'commandId op expectedRevision preset' : 'commandId op expectedRevision runId attemptId',
      ) ||
      (start ? body.preset !== 'spellimals-smoke' : !['pause', 'resume', 'stop'].includes(body.op))
    )
      fail(400, 'invalid')
    const previous = requests.get(body.commandId)
    if (previous) {
      if (Object.entries(body).some(([k, v]) => previous[k] !== v)) fail(409, 'conflict')
      return previous
    }
    if (start) {
      if (revision !== body.expectedRevision || [...runs.values()].some((r) => active.has(r.phase)))
        fail(409, 'busy')
      if (runs.size >= 32) fail(429, 'capacity')
      const id = randomUUID(),
        attemptId = randomUUID()
      const entry = record({ ...body, runId: id, attemptId }, 'accepted')
      revision++
      const run = create(id, attemptId, join(jobs, id), 'starting', randomUUID())
      run.pending = entry
      changed()
      launch(run, entry).catch((err) => {
        console.error('Managed run failed', err.message)
        run.phase = 'failed'
        run.monitor?.close()
        if (run.pending) record(run.pending, 'failed')
        run.pending = undefined
        changed()
      })
      return entry
    }
    const run = runs.get(body.runId)
    if (!run || run.attemptId !== body.attemptId || !run.monitor) fail(403, 'forbidden')
    if (
      run.revision !== body.expectedRevision ||
      run.pending ||
      !(
        run.phase === 'paused' ? ['resume', 'stop'] : run.phase === 'running' ? ['pause', 'stop'] : []
      ).includes(body.op)
    )
      fail(409, 'stale')
    if (!run.monitor.connected) fail(409, 'disconnected')
    run.pending = record(body, 'accepted')
    if (!run.monitor.command(body)) {
      record(run.pending, 'failed')
      run.pending = undefined
      fail(429, 'busy')
    }
    changed()
    return run.pending
  }
  function lookup(id) {
    const item = requests.get(id)
    if (!item) fail(404, 'missing')
    if (item.status === 'accepted' && item.op !== 'start') runs.get(item.runId)?.monitor?.query(id)
    return item
  }
  return {
    runs,
    publicRuns,
    command,
    lookup,
    attach,
    get revision() {
      return revision
    },
    get busy() {
      return [...runs.values()].some((r) => active.has(r.phase))
    },
    async close() {
      await Promise.all(
        [...runs.values()].map(async (run) => {
          await run.worker?.terminate()
          await run.monitor?.close()
        }),
      )
    },
  }
}
