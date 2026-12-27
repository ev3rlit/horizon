import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import test from 'node:test'
import {
  createExecutionScheduler,
  restoreExecutionScheduler,
  type SavedExecutionScheduler,
} from '../packages/engine/src/worlds'
import { get, owner, press, rejects } from './multi-world-execution-fixture.ts'

const json = (data: SavedExecutionScheduler): SavedExecutionScheduler => JSON.parse(JSON.stringify(data))

test('a fresh process drains every prefix of the existing 500 ms example from JSON alone', () => {
  function run(mode: string, input?: string) {
    const child = spawnSync(
      process.execPath,
      ['--import', 'tsx', 'tests/multi-world-execution-replay.mjs', mode],
      {
        env: { ...process.env, TSX_TSCONFIG_PATH: 'examples/rendering/tsconfig.joint.json' },
        input,
        encoding: 'utf8',
      },
    )
    assert.equal(child.status, 0, child.error?.message ?? child.stderr)
    return child.stdout
  }
  run('read', run('write'))
})

test('both empty and partially consumed requests retain interval number, carry and live generation', () => {
  for (const [through, steps] of [
    [8000, 0],
    [50000, 0],
    [50000, 1],
  ]) {
    const e = owner()
    const s = get(createExecutionScheduler([{ ...e, inputs: [press(1, 10000)] }]))
    get(s.advance(through / 1e6, 'virtual', { maxSteps: steps }))
    const saved = json(get(s.snapshot()))
    const target = owner('arena', saved.entries[0].world)
    rejects(createExecutionScheduler([target]), 'world.owner')
    const r = get(restoreExecutionScheduler([target], saved, get(s.snapshot())))
    const state = get(r.diagnostics('arena'))
    assert.deepEqual(
      [state.through, state.seq, state.remaining, state.retained, state.nextDue],
      [
        through,
        1,
        through === 8000 ? 0 : 6 - steps,
        through === 8000 ? 0 : through - steps * 8333,
        steps ? 16667 : 8333,
      ],
    )
    rejects(r.enqueue(press(1).scope, [press(1, 10000)]), 'execution.generation')
    rejects(r.enqueue(target.world.read().scope, [press(1, 10000)]), 'execution.source')
    assert.deepEqual(get(r.enqueue(target.world.read().scope, [press(1, 10000, 2)])), ['duplicate'])
    const frame = get(r.advance(through === 8000 ? 0.000333 : 0))
    assert.equal(frame.notices.length, through === 8000 ? 1 : 6 - steps)
    assert.equal(frame.notices[0].turn[0].ticket.at, steps ? 16667 : 8333)
    assert.equal(frame.notices[0].turn[0].seq, through === 8000 ? 2 : 1)
    assert.equal(
      frame.notices.every((n) => n.turn.every((j) => j.ticket.scope.generation === 2)),
      true,
    )
    assert.equal(get(r.advance(0)).notices.length, 0)
    assert.deepEqual(target.world.read().state.hits, through === 8000 ? [] : [1])
  }
})

test('restore preserves rotation, pause, time conversion carry and unapplied funding', () => {
  const jobs = [owner('east'), owner('west')]
  const s = get(createExecutionScheduler(jobs))
  const first = get(s.advance(0.016667, 'virtual', { maxSteps: 3 }))
  assert.deepEqual(first.attempts, ['east', 'west', 'east'])
  get(jobs[1].world.setPaused(true))
  const saved = json(get(s.snapshot()))
  const next = saved.entries.map((e) => owner(e.world.execution.scope.id, e.world))
  const r = get(restoreExecutionScheduler(next, saved, get(s.snapshot())))
  assert.equal(get(r.advance(0)).notices.length, 0)
  get(next[1].world.setPaused(false))
  assert.deepEqual(get(r.advance(0.016666, 'virtual', { maxSteps: 3 })).attempts, [
    'west',
    'east',
    'west',
  ])

  const scaled = { ...owner(), time: { scale: 0.333333 } }
  const a = get(createExecutionScheduler([scaled]))
  get(a.advance(1 / 120))
  const record = json(get(a.snapshot()))
  const b = get(
    restoreExecutionScheduler(
      [{ ...owner('arena', record.entries[0].world), time: scaled.time }],
      record,
      get(a.snapshot()),
    ),
  )
  for (let i = 0; i < 17; i++) {
    get(a.advance(1 / 120))
    get(b.advance(1 / 120))
    assert.deepEqual(get(a.snapshot()).entries[0].timing, get(b.snapshot()).entries[0].timing)
  }
})

test('bad snapshots, other registrations and policy changes leave the incumbent and every candidate untouched', () => {
  const current = [owner('east'), owner('west')]
  const s = get(createExecutionScheduler(current))
  get(s.advance(0.05, 'virtual', { maxSteps: 3 }))
  const before = get(s.snapshot())
  const candidates = before.entries.map((e) => owner(e.world.execution.scope.id, e.world))
  const seen: number[] = []
  current[0].world.subscribe((c) => seen.push(c.at))
  for (const bad of [
    { ...before, cursors: { ...before.cursors, virtual: [[0, 'west'] as const] } },
    { ...before, attempts: 1 },
    { ...before, entries: before.entries.map((e) => ({ ...e, timing: { ...e.timing, seq: 2 } })) },
    {
      ...before,
      entries: before.entries.map((e) => ({ ...e, inputs: { ...e.inputs, open: [press(1, 50001)] } })),
    },
  ])
    rejects(restoreExecutionScheduler(candidates, bad, before), 'world.snapshot')
  const invalid = { ...before, cursors: { ...before.cursors, virtual: [[0, 'missing'] as const] } }
  rejects(restoreExecutionScheduler(candidates, invalid, invalid), 'world.snapshot')
  rejects(
    restoreExecutionScheduler(
      [candidates[0], { ...candidates[1], execution: { maxSteps: 1 } }],
      before,
      before,
    ),
    'world.snapshot',
  )
  rejects(restoreExecutionScheduler([...candidates].reverse(), before, before), 'world.snapshot')
  assert.deepEqual(get(s.snapshot()), before)
  assert.deepEqual(seen, [])
  const resumed = get(restoreExecutionScheduler(candidates, json(before), before))
  assert.deepEqual(get(s.advance(0)).attempts, get(resumed.advance(0)).attempts)
  assert.deepEqual(seen, [25000, 33333, 41667, 50000])
})

test('tick zero does not imply a fresh owner, while structural owners retain drive-only compatibility', () => {
  const entry = owner()
  get(entry.world.advance({ clock: 'sim', seq: 1, through: 8000 }))
  assert.equal(entry.world.read().tick, 0)
  rejects(createExecutionScheduler([entry]), 'world.owner')
  const { read, nextDue, advance } = owner().world
  const external = get(createExecutionScheduler([{ world: { read, nextDue, advance }, clock: 'sim' }]))
  assert.equal(get(external.advance(0.05)).notices.length, 6)
  rejects(external.snapshot(), 'world.unsupported')
})
