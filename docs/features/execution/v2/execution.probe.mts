// 01 관측용. 기본 출력은 요약이고 --trace는 호출·턴과 최종 확정 목록을 모두 보존한다.
import assert from 'node:assert/strict'
import type { Result } from 'everlight-engine/result'
import {
  createExecutionScheduler,
  type FrameBudget,
  type ScheduledExecution,
} from 'everlight-engine/worlds'
import {
  advance,
  battle,
  take,
  tape,
  type Match,
} from '../../../../examples/rendering/execution/battle.ts'

const full = process.argv.includes('--trace')
const emit = (record: unknown) => console.log(JSON.stringify(record))
const code = (result: Result<unknown>) => (result.ok ? 'ok' : result.error.code)
const input = (world: Match, at = tape.attackAt, revision = 1) => ({
  scope: world.read().scope,
  source: ['attack'],
  clock: 'sim',
  at,
  revision,
})
const observe = (world: Match) => {
  const commits: ReturnType<Match['read']>[] = []
  world.subscribe((c) => commits.push(c))
  return commits
}

// EX-01·02. 실제 순회와 별개로 각 월드의 물리 기한과 동시 확정을 계산한다.
function run(name: string, ids: string[], cap?: number, policy?: ScheduledExecution['execution']) {
  const owners = ids.map((id) => battle(id))
  const commits = owners.map(observe)
  let now = 0
  const s = take(
    createExecutionScheduler(
      owners.map((world, i) => ({
        world,
        clock: 'sim',
        time: { source: 'realtime' },
        inputs: [input(world)],
        execution: i === 1 ? policy : undefined,
      })),
      () => now++,
    ),
  )
  function frame(us: number, limits: FrameBudget = {}) {
    const { notices, failures } = take(s.advance(us / 1e6, 'realtime', limits))
    assert.deepEqual(failures, [])
    assert(notices.length <= (limits.maxSteps ?? Infinity))
    const turns = notices.map(({ turn, receipt }) => {
      const { ticket, seq } = turn[0]
      assert.equal(receipt.status, 'committed')
      assert(turn.every((j) => j.ticket.at === ticket.at && j.ticket.scope.id === ticket.scope.id))
      return { id: ticket.scope.id, at: ticket.at, seq, work: turn.map((j) => j.work) }
    })
    const clocks = owners.map((w, i) => {
      const state = take(s.inspect(ids[i]))
      assert.equal(state.steps, commits[i].length)
      assert.equal(state.position, w.read().at)
      return { ...state, next: take(w.nextDue('sim')), lag: state.elapsed - state.position }
    })
    return { us, limits, turns, clocks }
  }
  const frames = []
  if (name === 'gap') {
    frames.push(frame(500000, { maxSteps: 0 }), frame(0, { maxSteps: 1 }))
  } else if (name === 'residual') {
    frames.push(frame(8000))
  } else if (name === 'time') {
    frames.push(frame(100000, { budgetMs: 3 }))
  } else if (name === 'hidden' || name === 'background' || name === 'paused') {
    const set = (hidden: boolean) =>
      take(name === 'paused' ? owners[1].setPaused(hidden) : s.setVisible(ids[1], !hidden))
    set(true)
    frames.push(frame(1000000, { maxSteps: cap }))
    set(false)
    frames.push(frame(16667, { maxSteps: cap }))
  } else {
    for (let i = 1; i <= 60; i++) {
      const t = (n: number) => Math.round((n * 1e6) / 60)
      frames.push(frame(t(i) - t(i - 1), { maxSteps: cap }))
    }
  }
  const before = frames.at(-1)!.clocks
  const flush = frame(0),
    again = frame(0)
  assert.equal(again.turns.length, 0)
  for (const [i, owner] of owners.entries()) {
    const ref = battle(ids[i]),
      expected = observe(ref)
    advance(ref, 1, 0, before[i].elapsed)
    assert.deepEqual(commits[i], expected)
    const deadline = (n: number) => Math.floor((25000 * n + 1) / 3)
    assert(deadline(expected.length + 1) > before[i].elapsed)
    for (const [k, c] of commits[i].entries()) {
      const n = k + 1
      assert(c.at <= before[i].elapsed)
      assert.deepEqual(
        [c.tick, c.at, c.state.physics, c.state.combat, c.state.ai, c.state.contacts, c.state.attacks],
        [n, deadline(n), n, Math.floor(n / 2), Math.floor(n / 12), n < 2 ? 0 : 2, n < 2 ? 0 : 1],
      )
    }
    ref.dispose()
    owner.dispose()
  }
  const spread = frames.map(({ clocks }) => {
    const totals = clocks.map((c) => c.steps)
    return Math.max(...totals) - Math.min(...totals)
  })
  emit({
    name,
    ids,
    cap,
    policy,
    before,
    maxSpread: Math.max(...spread),
    extra: flush.turns.length,
    first: frames.slice(0, 2).map((f) => f.turns.map((t) => t.id)),
    ...(full && { frames, flush, again, commits }),
  })
}
const pair = ['east', 'west']
for (const cap of [0, 1, 2, 3, 4]) run('base', pair, cap)
for (const cap of [3, 4]) run('reverse', [...pair].reverse(), cap)
for (const ids of [
  ['a', 'b'],
  ['z', 'b'],
])
  run('rename', ids, 3)
run('three', ['a', 'b', 'c'], 4)
run('priority', pair, 3, { priority: 10 })
run('hidden', pair, 3, { visibility: 'visible' })
run('background', pair, 3, { backgroundSteps: 0 })
run('paused', pair, 3)
for (const name of ['gap', 'residual', 'time']) run(name, pair)

// EX-03·05. 기존 event 포트만 이용한다. 60 Hz 소비 기한을 사전 입력과 직접 대조한다.
for (const edge of [50000, 1000000])
  for (const delta of [-1, 0, 1]) {
    const w = battle('p'),
      copy = battle('p')
    const direct = observe(w),
      scheduled = observe(copy)
    const at = edge + delta,
      through = edge + 16667
    const q = { clock: 'sim', seq: 1, through, inputs: [input(w, at)] }
    take(w.advance(q))
    const first = direct.find((c) => c.state.attacks)?.at
    assert.equal(first, delta > 0 ? through : edge)
    const replay = take(w.advance(q)).notices.length
    assert.equal(replay, 0)
    const changed = code(w.advance({ ...q, inputs: [] }))
    const late = code(w.advance({ ...q, seq: 2, inputs: [input(w, through, 2)] }))
    const source = [input(copy, at)]
    const s = take(
      createExecutionScheduler([
        { world: copy, clock: 'sim', time: { source: 'realtime' }, inputs: source },
      ]),
    )
    source.length = 0
    assert.deepEqual(take(s.advance(through / 1e6, 'realtime')).failures, [])
    assert.deepEqual(direct, scheduled)
    emit({ name: 'edge', at, first, replay, changed, late })
    w.dispose()
    copy.dispose()
  }
{
  const w = battle('p')
  const q = {
    clock: 'sim',
    seq: 1,
    through: 50000,
    inputs: [input(w, 50000, 2), input(w, 50000), input(w, 50000)],
  }
  const result = take(w.advance(q))
  assert.equal(w.read().state.attacks, 2)
  const presses = result.notices.at(-1)!.turn.find((job) => job.work === 'resolve')!.reads.presses
  assert.deepEqual(presses, [input(w, 50000), input(w, 50000, 2)])
  emit({ name: 'sameTime', presses })
  w.dispose()
}
{
  const w = battle('p')
  const q = { clock: 'sim', seq: 1, through: 50000, inputs: [input(w, 50000)] }
  const wrongClock = code(w.advance({ ...q, inputs: [{ ...q.inputs[0], clock: 'other' }] }))
  const wrongScope = code(
    w.advance({ ...q, inputs: [{ ...q.inputs[0], scope: { id: 'p', generation: 2 } }] }),
  )
  take(w.advance({ ...q, maxTurns: 0 }))
  const changed = code(w.advance({ ...q, inputs: [] }))
  const pending = code(w.advance({ ...q, seq: 2 }))
  const turns = take(w.advance(q)).notices.length
  const repeated = code(w.advance({ ...q, seq: 2, through: 66667 }))
  assert.equal(w.read().state.attacks, 1)
  emit({ name: 'pending', wrongClock, wrongScope, changed, pending, turns, repeated })
  w.dispose()
}

// EX-04. 최초 확정 전에도 닫힌 구간이 있을 수 있다.
for (const [through, maxTurns] of [
  [8000, 1],
  [50000, 0],
  [50000, 1],
  [50000, 6],
]) {
  const w = battle('p')
  const query = (owner: Match) => ({
    clock: 'sim',
    seq: 1,
    through,
    inputs: through < 10000 ? [] : [input(owner)],
  })
  take(w.advance({ ...query(w), maxTurns }))
  const saved = take(w.snapshot())
  const r = battle('p', false, JSON.parse(JSON.stringify(saved)))
  const other = battle('p', false, JSON.parse(JSON.stringify(saved)))
  const registered = createExecutionScheduler([{ world: other, clock: 'sim' }])
  const failures = registered.ok ? take(registered.value.advance(0.1)).failures.map((f) => f.code) : []
  const stale = through < 10000 ? undefined : code(r.advance(query(w)))
  const original = observe(w),
    resumed = observe(r)
  take(w.advance(query(w)))
  take(r.advance(query(r)))
  const rebase = (commits: typeof original) =>
    commits.map((c) => ({
      ...c,
      scope: r.read().scope,
      outputs: c.outputs.map((o) => ({ ...o, scope: r.read().scope })),
    }))
  assert.deepEqual(resumed, rebase(original))
  assert.deepEqual(w.read().state, r.read().state)
  emit({
    name: 'saved',
    through,
    maxTurns,
    tick: saved.tick,
    registered: code(registered),
    failures,
    stale,
    resumed: resumed.length,
    ...(full && { saved, original, restored: resumed }),
  })
  w.dispose()
  r.dispose()
  other.dispose()
}
