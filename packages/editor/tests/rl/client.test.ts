import { test } from 'node:test'
import assert from 'node:assert/strict'
import { setImmediate as next } from 'node:timers/promises'
import { connect, createImport, type Run, type SelectionReport, type State } from '../../src/rl/client'
import type { Bridge } from '../../src/rl/client/import'

function run(id: string): Run {
  return {
    id,
    attemptId: 'attempt',
    phase: 'running',
    revision: 1,
    version: 1,
    generation: 1,
    steps: 1,
    buffered: 0,
    updates: 0,
    canControl: true,
  }
}
const single = [{ id: 'local', title: '로컬' }]
function manager(presets = single) {
  let send: (summary: unknown) => void = () => assert.fail('No listener')
  let state: State,
    seq = 0,
    streams = 0,
    disconnected = 0
  const runs = [run('one'), run('two')]
  const paths: string[] = []
  const cancelled = new Set<string>()
  const pending: { resolve: () => void; requestId: string }[] = []
  const commands: string[] = []
  const starts: string[] = []
  const ok = (value: object) => ({ status: 200, value })
  const transport: Bridge = {
    subscribe(listener) {
      send = listener
      return () => {
        send = () => assert.fail('Already closed')
      }
    },
    async run(message) {
      const { kind, path, requestId, body } = message as {
        kind: string
        path: string
        requestId: string
        body: { commandId: string; preset?: string }
      }
      if (kind === 'stream') {
        streams++
        return
      }
      if (kind === 'disconnect') {
        disconnected++
        return
      }
      if (kind === 'ack') return
      if (kind === 'cancel') {
        cancelled.add(requestId)
        return
      }
      paths.push(path)
      if (path === '/session') return ok({ major: 1, csrf: 'csrf', instance: 'manager', presets })
      if (path === '/commands') {
        commands.push(body.commandId)
        if (body.preset) starts.push(body.preset)
        throw Error('connection lost after acceptance')
      }
      if (path.startsWith('/commands/')) return ok({ runId: 'started', status: 'accepted' })
      const url = new URL(path, 'http://localhost')
      const [, , id, part] = url.pathname.split('/')
      const version = Number(url.searchParams.get('version'))
      const generation = runs.find((r) => r.id === id)!.generation
      if (part === 'report') return ok({ runId: id, version, generation })
      if (part === 'detail') {
        await new Promise<void>((resolve) => pending.push({ resolve, requestId }))
        return ok({ version, row: { key: url.searchParams.get('key'), sessionRef: id, generation } })
      }
      assert(part === 'rows' || part === 'events')
      return ok({ version, items: [], total: 0, next: null })
    },
  }
  const client = connect((s) => {
    state = s
  }, transport)
  return {
    runs,
    client,
    cancelled,
    commands,
    starts,
    pending,
    paths,
    status: () => ({ streams, disconnected, state }),
    notify(owner = true) {
      send({
        instance: 'manager',
        epoch: 'one',
        seq: ++seq,
        revision: 1,
        runs: structuredClone(runs),
        owner,
        skipped: 0,
      })
    },
  }
}

test('Two runs share one stream and 14 views share one read without sharing cancellation', async () => {
  const m = manager()
  await next()
  m.notify()
  const { client, runs, paths, pending } = m
  const views: SelectionReport[] = []
  const release = Array.from({ length: 14 }, () => client.select(runs[0], (r) => views.push(r)))
  let second!: SelectionReport
  const off = client.select(runs[1], (r) => {
    second = r
  })
  await next()
  assert.equal(views.length, 14)
  assert.equal(m.status().streams, 1)
  assert.equal(m.status().state.instance, 'manager')
  assert.equal(paths.filter((p) => p.startsWith('/runs/one/')).length, 3)
  const first = new AbortController(),
    keep = new AbortController()
  const a = views[0].detail!('same', first.signal)
  const b = views[1].detail!('same', keep.signal)
  const c = second.detail!('same', keep.signal)
  assert.equal(pending.length, 2)
  first.abort()
  await assert.rejects(a)
  assert.equal(m.cancelled.size, 0)
  pending.forEach((p) => p.resolve())
  assert.equal((await b).sessionRef, 'one')
  assert.equal((await c).sessionRef, 'two')
  assert.equal((await views[3].detail!('same', keep.signal)).sessionRef, 'one')
  assert.equal(pending.length, 2)
  release.forEach((unsubscribe) => unsubscribe())
  await assert.rejects(views[0].detail!('same', keep.signal))
  assert.equal((await second.detail!('same', keep.signal)).sessionRef, 'two')
  const waiting = second.detail!('delayed', keep.signal)
  off()
  assert(m.cancelled.has(pending[2].requestId))
  pending[2].resolve()
  await assert.rejects(waiting)
  client.close()
  client.close()
  assert.equal(m.status().disconnected, 1)
})

test('A replacement invalidates cached and in-flight rows even with the same key and run ID', async () => {
  const m = manager()
  await next()
  m.notify()
  let invalidated = 0
  const values: SelectionReport[] = []
  const original = m.status().state.runs[0]
  m.client.select(
    original,
    (r) => values.push(r),
    () => {
      invalidated++
    },
  )
  await next()
  const signal = new AbortController().signal
  const delayed = values[0].detail!('A', signal)
  m.runs[0].generation++
  m.runs[0].version++
  m.notify()
  assert.equal(invalidated, 1)
  m.pending[0].resolve()
  await assert.rejects(delayed)
  await next()
  assert.equal(values.length, 2)
  const now = values[1].detail!('A', signal)
  m.pending[1].resolve()
  assert.equal((await now).generation, 2)
  m.runs[0].version = 0
  m.notify()
  await assert.rejects(values[1].detail!('A', signal))
  assert.equal(invalidated, 2)
  m.runs[0].attemptId = 'other'
  m.runs[0].version = 1
  m.notify()
  await next()
  assert.equal(values.length, 2)
  m.client.close()
})

test('Two controllers share a receipt and a lost response never replays a successful request', async () => {
  const m = manager()
  await next()
  m.notify(false)
  await assert.rejects(m.client.start())
  assert.equal(m.commands.length, 0)
  m.notify()
  const old = m.status().state.runs[0]
  assert.deepEqual(await Promise.all([m.client.start(), m.client.start()]), ['started', 'started'])
  assert.equal(m.commands.length, 1)
  assert.deepEqual(m.starts, ['local'])
  assert(m.paths.includes('/commands/' + m.commands[0]))
  m.runs[0].revision++
  m.notify()
  await assert.rejects(m.client.command(old, 'stop'))
  assert.equal(m.commands.length, 1)
  m.client.close()
  await assert.rejects(m.client.start())
})

test('A start requires an available preset and an explicit choice among multiple entries', async () => {
  for (const presets of [[], [...single, { id: 'other', title: '별도 실행' }]]) {
    const m = manager(presets)
    await next()
    m.notify()
    assert.deepEqual(m.status().state.presets, presets)
    await assert.rejects(m.client.start())
    await assert.rejects(m.client.start('unknown'))
    assert.deepEqual(m.commands, [])
    if (presets.length) {
      await m.client.start('other')
      assert.deepEqual(m.starts, ['other'])
    }
    m.client.close()
  }
})

test('Each offline importer retains and revokes its own source snapshot and worker', async (t) => {
  const previous = globalThis.Worker
  const workers: FakeWorker[] = []
  class FakeWorker {
    stopped = false
    source = ''
    replay = false
    onmessage!: (event: { data: object }) => void
    constructor() {
      workers.push(this)
    }
    postMessage({ sourceRef, replay }: { sourceRef: string; replay: boolean }) {
      this.source = sourceRef
      this.replay = replay
    }
    finish() {
      this.onmessage({ data: { report: { runId: this.source } } })
    }
    terminate() {
      this.stopped = true
    }
  }
  globalThis.Worker = FakeWorker as unknown as typeof Worker
  t.after(() => {
    globalThis.Worker = previous
  })
  const a = createImport(),
    b = createImport()
  const files = [new File(['{}'], 'inputs.json')]
  const first = a.openFiles(files)
  const second = b.openFiles(files)
  assert.notEqual(workers[0].source, workers[1].source)
  b.closeImport()
  assert(workers[1].stopped)
  assert(!workers[0].stopped)
  await assert.rejects(second)
  workers[0].finish()
  const retained = await first
  const replay = a.verifyOffline()
  assert(workers[2].replay)
  workers[2].finish()
  assert.equal((await replay).runId, retained.runId)
  a.closeImport()
  await assert.rejects(a.verifyOffline())
})
