import { test } from 'node:test'
import assert from 'node:assert/strict'
import { defineWorld } from '../../../engine/src/world'
import { Editor } from '../../src/model/editor'
import { defineWorkspace } from '../../src/model/workspace'
import { TrainingSession, trainingSession, trainingCounts } from '../../src/rl/workspace/session'
import type { Run, State, SelectionReport, Connection, WorldFrame } from '../../src/rl/client'
import reference from '../../../../docs/features/spatial-editor/boreal.workspace.json' with { type: 'json' }
import world from '../../../../examples/studio/worlds/01-boreal.json' with { type: 'json' }

function insert(editor: Editor) {
  const r = editor.insertCanvas(
    { id: 'training-review', version: 1 },
    {},
    { sheet: editor.activeTab.id, revision: editor.layoutRevision },
  )
  assert(r.ok)
  assert.equal(r.value.size, 14)
  return (name: string) => r.value.get(name)!
}
function setup() {
  const e = new Editor(defineWorkspace(reference), defineWorld(world), async () => assert.fail())
  return { e, id: insert(e) }
}
const run = (id: string): Run => ({
  id,
  attemptId: 'attempt-1',
  phase: 'running',
  revision: 1,
  version: 1,
  generation: 1,
  steps: 3,
  buffered: 3,
  updates: 0,
  canControl: true,
})
function fixture(id: string): SelectionReport {
  return {
    runId: id,
    task: 'spellimals-draft-v1',
    status: 'ok',
    fields: [],
    seats: [],
    rows: [],
    checks: [],
    issues: [],
    trainer: [],
    counts: { steps: 3, preparations: 0, terminals: 0, tails: 0, attempts: 1, recoveries: 0 },
    comparison: { changed: 0, probes: [], scores: [], fork: [], modelVerified: false },
    // Deliberately reuse every short identifier in independent runs.
    timeline: ['A', 'B', 'A'].map((slot, i) => ({
      key: id + '-' + i,
      slot,
      generation: 1,
      episode: 1,
      decision: i === 2 ? 2 : 1,
      sessionRef: 's1',
      request: i + 1,
      line: i + 1,
      startByte: 0,
      endByte: 1,
      event: { seed: 71, point: { reward: i } },
    })),
  }
}
function manager(worldFrame?: Connection['worldFrame']) {
  const runs = [run('private-run-1'), run('private-run-2')]
  const events: string[] = []
  let changed!: (status: State) => void
  const readers = new Map<string, { send: (report: SelectionReport) => void; invalidate?: () => void }>()
  const emit = (owner = true, instance = 'manager') =>
    changed({ runs, connected: true, owner, instance, skipped: 0 })
  const connect = (update: typeof changed): Connection => {
    changed = update
    events.push('connect')
    emit()
    return {
      worldFrame,
      claim: async () => {
        events.push('claim')
      },
      start: async () => {
        events.push('start')
        return runs[1].id
      },
      command: async (r, action) => {
        events.push(action + ':' + r.id)
      },
      select(r, send, invalidate) {
        events.push('read:' + r.id)
        readers.set(r.id, { send, invalidate })
        send(fixture(r.id))
        return () => {
          events.push('release:' + r.id)
        }
      },
      close() {
        events.push('close')
      },
    }
  }
  return { connect, events, runs, readers, emit }
}

test('two templates share a manager, not selections; pins and matching survive hiding and rewire', () => {
  const { e, id } = setup()
  const second = insert(e)
  const { connect, events, runs, readers, emit } = manager()
  const s = new TrainingSession(e, connect)
  const hideAll = s.subscribe(() => {})
  const a = (name: string) => s.view(id(name))!
  const b = (name: string) => s.view(second(name))!
  assert.equal(e.notes.bindings?.length, 30)
  assert.deepEqual(events, [])
  s.connect(a('source').node)
  s.connect(b('source').node)
  s.load(a('source').node, runs[0])
  s.load(b('source').node, runs[1])
  assert.equal(a('hand').selected?.key, 'private-run-1-2')
  assert.equal(b('hand').selected?.key, 'private-run-2-2')
  s.pin(a('hand'), true)
  const cursor = a('decisions')
  s.select(cursor, cursor.source!.rows[1])
  assert.equal(a('replay').selected?.slot, 'B')
  assert.equal(a('hand').selected?.slot, 'A')
  assert.equal(b('replay').selected?.slot, 'A')
  hideAll()
  const to = { tool: id('rewards'), port: 'decision' }
  assert(e.unwire(to).ok)
  assert(e.wire({ from: { tool: second('decisions'), port: 'decision' }, to }).ok)
  assert(a('rewards').mismatch)
  assert.equal(a('rewards').selected, undefined)
  assert.equal(a('rewards').source, a('source').source)
  s.subscribe(() => {})
  assert(a('hand').node.cursor.fixed)
  assert(!JSON.stringify(e.exportLayout()).includes('private-run'))
  assert.deepEqual(events, ['connect', 'read:private-run-1', 'read:private-run-2'])
  const old = readers.get(runs[1].id)!
  s.load(b('source').node, runs[0])
  assert(!a('rewards').mismatch)
  assert.equal(b('hand').source, a('hand').source)
  old.send(fixture(runs[1].id))
  assert.equal(b('hand').source?.report?.runId, runs[0].id)
  readers.get(runs[0].id)!.invalidate!()
  assert.equal(a('hand').selected, undefined)
  assert.equal(b('hand').selected, undefined)
  assert(!a('hand').node.cursor.fixed)
  emit(true, 'other-manager')
  assert.equal(a('hand').source, undefined)
  assert.equal(b('replay').source, undefined)
  e.instances.dispose()
  assert.deepEqual(events.slice(3), ['release:private-run-2', 'release:private-run-1', 'close'])
})

test('only the current owner control may submit commands and starting needs explicit viewing', async () => {
  const { e, id } = setup()
  const { connect, events, runs, emit } = manager()
  const s = new TrainingSession(e, connect)
  s.subscribe(() => {})
  const source = s.view(id('source'))!.node
  const control = s.view(id('control'))!.node
  s.connect(source)
  emit(false)
  await s.control(control, 'start')
  emit()
  await s.control(source, 'start')
  await Promise.all([s.control(control, 'start'), s.control(control, 'start')])
  assert.deepEqual(events, ['connect', 'start'])
  assert(!s.view(control.id)?.run)
  s.viewStarted(control)
  assert.equal(s.view(control.id)?.run, runs[1])
  await s.control(control, 'stop', '', runs[0])
  assert(s.fault)
  await s.control(control, 'pause', '', runs[1])
  assert.deepEqual(events.slice(2), ['read:private-run-2', 'pause:private-run-2'])
  s.arena(source)
  await s.control(control, 'resume', '', runs[1])
  assert.equal(events.at(-1), 'release:private-run-2')
  e.instances.dispose()
  assert.equal(events.at(-1), 'close')
})

test('same-id restore, last owner and deletion release only the correct local approvals', async () => {
  const { e, id } = setup()
  let resolve!: (report: SelectionReport) => void
  const pending = new Promise<SelectionReport>((deliver) => {
    resolve = deliver
  })
  let count = 0
  const closed: number[] = []
  const importer = () => {
    const n = ++count
    return {
      closeImport: () => {
        closed.push(n)
      },
      openDesktop: async () => undefined,
      openFiles: async () => (n === 1 ? pending : fixture('private-' + n)),
      verifyOffline: async () => fixture('private-' + n),
    }
  }
  const s = new TrainingSession(e, undefined, importer)
  let hide = s.subscribe(() => {})
  const source = id('source')
  const opening = s.open(s.view(source)!.node, [])
  await s.open(s.view(source)!.node, [])
  resolve(fixture('discarded'))
  await opening
  assert.deepEqual(closed, [1])
  const local = s.view(source)!.source!
  assert.equal(local.report?.runId, 'private-2')
  const hand = id('hand')
  assert(e.unwire({ tool: hand, port: 'decision' }).ok)
  assert(!s.view(hand)?.source)
  s.choose(s.view(hand)!.node, local)
  s.arena(s.view(source)!.node)
  assert.equal(s.view(hand)!.source, local)
  assert.deepEqual(closed, [1])
  const layout = e.exportLayout()
  assert(!JSON.stringify(layout).includes('private-2'))
  hide()
  assert(e.openLayout(layout).ok)
  assert.deepEqual(closed, [1, 2])
  hide = s.subscribe(() => {})
  assert(!s.view(hand)?.source)
  assert(!s.view(source)?.source)
  s.arena(s.view(source)!.node)
  assert.equal(s.view(id('seats'))!.arenaIndex, 1)
  s.selectArena(s.view(id('decisions'))!, 2)
  assert.equal(s.view(id('seats'))!.arenaIndex, 2)
  assert(e.layout([{ kind: 'close', id: source }], e.activeTab.id).ok)
  assert.equal(s.view(id('seats'))?.source, undefined)
  assert(e.travelLayout('undo').ok)
  assert.equal(s.view(source)?.source, undefined)
  hide()
  e.instances.dispose()
})

test('session identity follows its editor, even with matching layouts', () => {
  const { e, id } = setup()
  const other = setup().e
  const s = trainingSession(e),
    t = trainingSession(other)
  s.subscribe(() => {})
  t.subscribe(() => {})
  s.arena(s.view(id('source'))!.node)
  assert.equal(trainingSession(e), s)
  assert(!t.view(id('source'))!.source)
  e.instances.dispose()
  other.instances.dispose()
})

test('P1-C · pinning any number of independent consumers, releasing just one, and reloading the same source', () => {
  const { e, id } = setup()
  const { connect, runs, readers } = manager()
  const s = new TrainingSession(e, connect)
  s.subscribe(() => {})
  const at = (name: string) => s.view(id(name))!
  const source = at('source').node
  s.connect(source)
  s.load(source, runs[0])
  const initial = at('decisions').source!.rows
  s.select(at('decisions'), initial[0])
  for (const name of ['hand', 'mask', 'replay']) s.pin(at(name), true)
  s.select(at('decisions'), initial[1])
  const newer = fixture(runs[0].id)
  newer.timeline!.push({ ...initial[1], generation: 2, key: 'next-generation' })
  readers.get(runs[0].id)!.send(newer)
  assert.equal(at('decisions').selected?.slot, 'B')
  assert.equal(at('decisions').selected?.generation, 1)
  for (const name of ['hand', 'replay', 'mask']) assert.equal(at(name).selected?.slot, 'A')
  s.pin(at('replay'), false)
  assert.equal(at('replay').selected?.slot, 'B')
  assert.equal(at('mask').selected?.slot, 'A')
  assert.equal(at('hand').selected?.slot, 'A')
  s.select(at('replay'), initial[2]) // old report, same key
  assert.equal(at('replay').selected?.slot, 'B')
  s.select(at('replay'), newer.timeline![2])
  assert.equal(at('replay').selected?.decision, 2)
  assert.equal(at('decisions').selected?.slot, 'B')
  const stale = at('hand')
  s.load(source, runs[1])
  s.select(stale, initial[1])
  assert.equal(at('hand').selected?.slot, 'A')
  assert(!at('hand').node.cursor.fixed)
  e.instances.dispose()
})

test('attached and offline counts come from actual trainer events, never a placeholder zero', () => {
  const selected = fixture('stored')
  const attached = { ...run('stored'), phase: 'attached', steps: 0 }
  assert.deepEqual(trainingCounts(selected, attached), {
    steps: 3,
    buffered: undefined,
    updates: undefined,
  })
  assert.deepEqual(trainingCounts(selected), trainingCounts(selected, attached))
  const base = {
    runId: 'stored',
    attemptId: 'a',
    hostId: 'h',
    trainerId: 't',
    rolloutId: 0 as const,
    monotonicNs: '100',
    policyRevision: 1,
    normRevision: 1,
  }
  selected.trainer = [
    { ...base, kind: 'Buffered', seq: 1, buffered: 64, rows: [], rowIndex: 15 },
    { ...base, kind: 'UpdateSucceeded', seq: 2, durationMs: 100, metrics: {} },
  ]
  assert.deepEqual(trainingCounts(selected, attached), { steps: 3, buffered: 64, updates: 1 })
  assert.deepEqual(trainingCounts(selected), trainingCounts(selected, attached))
})

test('a command accepted by an earlier manager cannot offer its receipt in a new manager session', async () => {
  const { e, id } = setup()
  const { connect, emit } = manager()
  const s = new TrainingSession(e, connect)
  s.subscribe(() => {})
  s.connect(s.view(id('source'))!.node)
  const receipt = s.control(s.view(id('control'))!.node, 'start')
  emit(false, 'new-manager')
  await receipt
  assert.equal(s.started, '')
  assert.equal(s.busy, '')
  assert.equal(s.status.owner, false)
  e.instances.dispose()
})

test('Generic observers follow a lane, pin independently and clear recycled keys after invalidation', () => {
  const { e } = setup()
  const { connect, runs, readers } = manager()
  const s = new TrainingSession(e, connect)
  const insertMonitor = () => {
    const r = e.insertCanvas(
      { id: 'training-monitor', version: 1 },
      {},
      { sheet: e.activeTab.id, revision: e.layoutRevision },
    )
    assert(r.ok)
    return (name: string) => s.view(r.value.get(name)!)!
  }
  s.subscribe(() => {})
  const a = insertMonitor(),
    b = insertMonitor()
  const id = runs[0].id
  s.connect(a('session').node)
  s.load(a('session').node, runs[0])
  s.load(b('session').node, runs[0])
  const reader = readers.get(id)!
  const base = { sessionRef: 'test', generation: 1, episode: 1, reward: 0, terminal: false }
  const first = { ...base, key: 'one', slot: 'A', decision: 1 }
  const second = { ...base, key: 'two', slot: 'B', decision: 1 }
  const third = { ...base, key: 'three', slot: 'A', decision: 2 }
  const neutral = { ...fixture(id), timeline: undefined, training: { steps: [first, second, third] } }
  reader.send(neutral)
  assert.equal(a('environment').step, third)
  s.selectStep(a('environment'), first)
  s.selectStep(a('environments'), second, true)
  assert.equal(a('environment').step, first)
  assert.equal(b('environment').step, third)
  s.follow(a('environment'))
  assert.equal(a('environment').step, second)
  const next = { ...second, key: 'next', generation: 2, episode: 2 }
  reader.send({ ...neutral, training: { steps: [first, second, third, next] } })
  assert.equal(a('environment').step, next)
  const old = a('environment')
  s.selectStep(old, second)
  reader.invalidate!()
  assert(!a('environment').step)
  const replacement = { ...first, reward: 15 }
  reader.send({ ...neutral, training: { steps: [replacement] } })
  s.selectStep(old, second)
  assert.equal(a('environment').step, replacement)
  assert(!a('environment').node.cursor.fixed)
  assert(!JSON.stringify(e.exportLayout()).includes(id))
  e.instances.dispose()
})

test('a live lane works before step one and a late answer cannot paint a different selection', async () => {
  const { e } = setup()
  const canvas = e.insertCanvas(
    { id: 'training-monitor', version: 1 },
    {},
    { sheet: e.activeTab.id, revision: e.layoutRevision },
  )
  assert(canvas.ok)
  let reply!: (value: WorldFrame) => void
  const { connect, runs, readers } = manager(
    () =>
      new Promise((resolve) => {
        reply = resolve
      }),
  )
  const run = runs[0]
  run.worldView = { kind: 'spellimals-v1', slots: ['A', 'B', 'C'] }
  const s = new TrainingSession(e, connect)
  const show = (key: string) => s.view(canvas.value.get(key)!)!
  s.subscribe(() => {})
  s.connect(show('session').node)
  s.load(show('session').node, run)
  readers.get(run.id)!.invalidate!()
  s.selectWorld(show('environments'), 'B')
  const early = show('environment')
  assert.equal(early.step, undefined)
  assert.equal(early.slot, 'B')
  assert(early.live)
  const answer = { generation: 1, episode: 1, sequence: 10, slot: 'B', decision: 0, scene: {} }
  const read = s.worldFrame(early, 'B', 0, new AbortController().signal)
  s.selectWorld(show('environments'), 'C')
  reply(answer)
  assert.equal(await read, undefined)
  assert.equal(show('environment').slot, 'C')
  s.selectWorld(show('environments'), 'unknown')
  assert.equal(show('environment').slot, 'C')
  const same = s.worldFrame(show('environment'), 'C', 1, new AbortController().signal)
  reply({ ...answer, slot: 'C' })
  assert.equal((await same)?.sequence, 10)
  e.instances.dispose()
})
