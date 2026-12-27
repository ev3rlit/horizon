import { Worker } from 'node:worker_threads'
import { spawn } from 'node:child_process'
import {
  appendFileSync,
  constants,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
} from 'node:fs'
import { join } from 'node:path'
import { open } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { install } from './presets.mjs'
import { readBytes, sourceFile, sourceId } from './source.mjs'
import { createMonitor } from './monitor.mjs'
import { catalog } from '../../../../desktop/rl-records.cjs'

const root = fileURLToPath(new URL('../../../../', import.meta.url))
const uid = /^[a-zA-Z0-9-]{1,80}$/
export const fail = (status, message) => {
  throw Object.assign(Error(message), { status })
}
const active = new Set(['starting', 'running', 'paused', 'stopping', 'checking'])
const exact = (o, fields) => Object.keys(o).sort().join(',') === fields.split(' ').sort().join(',')
// This directory is a transient channel from a single local child process.
// The normal recording catalog, manifest, and command ledger never reference it.
function createView(view) {
  const directory = mkdtempSync(join(tmpdir(), 'everlight-worlds-'))
  let disposed = false
  const dispose = () => {
    if (disposed) return
    try {
      rmSync(directory, { recursive: true, force: true, maxRetries: 3 })
      disposed = true
      process.off('exit', dispose)
    } catch {
      // Retry on process exit. Cleanup of display-only state cannot fail a batch.
      console.warn('Unable to remove the world view directory')
    }
  }
  process.once('exit', dispose)
  return {
    directory,
    view,
    dispose,
    async read(slot, after) {
      if (!view.slots.includes(slot) || !Number.isSafeInteger(after) || after < 0)
        fail(400, 'frame range')
      let handle
      try {
        // An atomic rename may replace this slot while we read it. One pinned
        // file descriptor always reads a single publication, even after unlink.
        handle = await open(
          join(directory, slot + '.json'),
          constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
        )
        const st = await handle.stat()
        if (!st.isFile() || st.nlink > 1) fail(400, 'frame type')
        if (st.size > 512 * 1024) fail(413, 'frame size')
        const data = Buffer.alloc(st.size)
        if ((await handle.read(data, 0, data.length, 0)).bytesRead !== data.length)
          fail(409, 'frame changed')
        const frame = JSON.parse(data)
        const positive = (v) => Number.isSafeInteger(v) && v > 0
        if (
          frame?.slot !== slot ||
          !positive(frame.sequence) ||
          !positive(frame.episode) ||
          !positive(frame.generation) ||
          !Number.isSafeInteger(frame.decision) ||
          frame.decision < 0 ||
          !frame.scene ||
          typeof frame.scene !== 'object' ||
          Array.isArray(frame.scene)
        )
          fail(400, 'frame format')
        if (frame.sequence <= after) return
        const { episode, generation, decision, sequence, scene } = frame
        return { slot, episode, generation, decision, sequence, scene }
      } catch (error) {
        if (error.code === 'ENOENT') return
        if (error.status) throw error
        fail(400, 'frame format')
      } finally {
        await handle?.close()
      }
    },
  }
}

export function registry({ base, changed, timingOnly = false, presets }) {
  const installed = install(presets)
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
  function create(id, attemptId, folder, phase, hostId, preset) {
    const run = {
      id,
      attemptId,
      folder,
      phase,
      hostId,
      preset,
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
  function watch(run, source) {
    const { id, attemptId, hostId, folder, sourceRef } = run
    const worker = (run.worker = new Worker(new URL('./index-worker.mjs', import.meta.url), {
      workerData: { id, attemptId, hostId, folder, sourceRef, source },
    }))
    function clear(generation) {
      run.reports.clear()
      run.generation = generation
      run.steps = 0
      if (!run.monitor) run.buffered = run.updates = 0
      run.slots = []
    }
    worker.on('error', (error) => {
      console.error('record worker', error.message)
      clear((run.generation ?? 0) + 1)
      run.error = '기록 검사기 오류'
      changed()
    })
    worker.on('message', ({ report, error, generation, invalidate }) => {
      if (invalidate) {
        clear(generation)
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
      if (report.training && !run.monitor) {
        run.buffered = report.training.buffered ?? 0
        run.updates = report.training.updates ?? 0
      }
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
    const source = sourceFile(files)
    if (!source) throw Error('Choose a run directory with inputs.json or training.json')
    const f = files.get(source)
    if (source === 'inputs.json' && f.st.size > 65536) throw Error('Invalid run metadata')
    const id = sourceId(source, await readBytes(f))
    if (typeof id !== 'string' || !uid.test(id) || runs.has(id) || runs.size >= 32)
      throw Error('Invalid or duplicate run')
    const run =
      source === 'training.json'
        ? create(id, randomUUID(), folder, 'attached')
        : create(id, 'legacy', folder, 'attached', 'legacy')
    watch(run, source)
    changed()
    return id
  }
  // Recover request decisions without ever spawning a second trainer on restart.
  for (const entry of requests.values()) {
    if (entry.op !== 'start') continue
    revision++
    const folder = join(jobs, entry.runId)
    if (
      (!existsSync(join(folder, 'inputs.json')) && !existsSync(join(folder, 'training.json'))) ||
      runs.size >= 32
    )
      continue
    const phase = installed.get(entry.preset)?.recover?.(folder) ?? 'unknown'
    const run = create(entry.runId, entry.attemptId, folder, phase, undefined, entry.preset)
    watch(run)
  }
  function publicRuns(owner) {
    return Array.from(runs.values(), (r) => ({
      id: r.id,
      attemptId: r.attemptId,
      phase: r.phase,
      preset: r.preset,
      worldView: r.frames?.view,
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
    const preset = installed.get(entry.preset)
    const { task, spaceSha, specSha, args, verify } = await preset.prepare(run.folder)
    const retire = () => {
      const frames = run.frames
      if (!frames) return
      // A viewer can still have the last advertised slots until the next
      // summary. Keep only their names while the trainer verifies its output.
      run.retiredSlots = frames.view.slots
      run.frames = undefined
      frames.dispose()
    }
    if (typeof verify !== 'function') throw Error('Missing preset completion check')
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
      if (run.phase === 'checking') retire()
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
        if (event.kind === 'Buffered' && Number.isSafeInteger(event.buffered))
          run.buffered = Math.max(run.buffered, event.buffered)
        if (event.kind === 'UpdateSucceeded') run.updates++
        changed()
      },
      onDisconnect: () => changed(),
    }))
    let code, child
    try {
      const env = { ...process.env, EVERLIGHT_MONITORED: '1' }
      delete env.EVERLIGHT_WORLD_FRAMES
      if (preset.worldView && !timingOnly) {
        try {
          run.frames = createView(preset.worldView)
          env.EVERLIGHT_WORLD_FRAMES = run.frames.directory
        } catch {
          // Training can still run and publish committed history without a viewer.
          run.error = '실시간 월드 화면을 열 수 없습니다. 학습 기록은 계속 제공됩니다.'
        }
        changed()
      }
      child = run.child = spawn(process.execPath, args, {
        cwd: root,
        env,
        stdio: ['pipe', 'ignore', 'inherit'],
        detached: process.platform !== 'win32',
      })
      child.stdin.on('error', () => {})
      child.stdin.end(JSON.stringify({ ...monitor.config, timingOnly }))
      watch(run)
      code = await new Promise((resolve, reject) => {
        child.once('error', reject)
        child.once('exit', resolve)
      })
    } finally {
      run.child = undefined
      run.phase = 'checking'
      retire()
      changed()
      await monitor.close()
    }
    // A killed Python child can strand its private host. Only signal this job's own process group.
    if (code !== 0 && process.platform !== 'win32' && child.pid) {
      try {
        process.kill(-child.pid, 'SIGTERM')
      } catch (e) {
        if (e.code !== 'ESRCH') throw e
      }
    }
    const phase = code === 0 ? 'completed' : code === 75 ? 'interrupted' : 'failed'
    run.phase = (await verify(phase)) ? phase : 'failed'
    run.retiredSlots = undefined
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
      (start
        ? typeof body.preset !== 'string' || !uid.test(body.preset)
        : !['pause', 'resume', 'stop'].includes(body.op))
    )
      fail(400, 'invalid')
    const previous = requests.get(body.commandId)
    if (previous) {
      if (Object.entries(body).some(([k, v]) => previous[k] !== v)) fail(409, 'conflict')
      return previous
    }
    if (start) {
      if (!installed.get(body.preset)) fail(400, 'invalid')
      if (revision !== body.expectedRevision || [...runs.values()].some((r) => active.has(r.phase)))
        fail(409, 'busy')
      if (runs.size >= 32) fail(429, 'capacity')
      const id = randomUUID(),
        attemptId = randomUUID()
      const entry = record({ ...body, runId: id, attemptId }, 'accepted')
      revision++
      const run = create(id, attemptId, join(jobs, id), 'starting', randomUUID(), body.preset)
      run.pending = entry
      changed()
      launch(run, entry).catch((err) => {
        console.error('Managed run failed', err.message)
        run.phase = 'failed'
        run.retiredSlots = undefined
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
    presets: installed.descriptions,
    advisor: installed.advisor,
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
