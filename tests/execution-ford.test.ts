import assert from 'node:assert/strict'
import test from 'node:test'
import { execFileSync } from 'node:child_process'
import { writeFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import expected from '../docs/features/execution/v2/integration-expected.json' with { type: 'json' }
import {
  input,
  due,
  point,
  runFord,
  take,
  command,
  project,
  effects,
  type Row,
  type Commit,
} from './fixtures/ford-execution'
import { displayFor } from './fixtures/ford-display'

const reference: Row[] = execFileSync(
  process.execPath,
  ['docs/features/execution/v2/integration-contract.check.mjs', '--commits'],
  { encoding: 'utf8' },
)
  .trim()
  .split('\n')
  .map((s) => JSON.parse(s))
const record = (name: string, rows: unknown[]) => {
  const out = process.env.EVERLIGHT_FORD_TRACE
  if (!out) return
  mkdirSync(out, { recursive: true })
  writeFileSync(join(out, name + '.jsonl'), rows.map((r) => JSON.stringify(r)).join('\n') + '\n')
}
const json = <T>(v: T): T => JSON.parse(JSON.stringify(v))

test('ford field, input windows and contact depth stay independent of the display cadence', () => {
  for (const [x, inside, h, d, deep] of expected.depthCases as [
    number,
    number,
    number,
    number | null,
    boolean,
  ][]) {
    const result = point(x, 1500, inside)
    assert.ok(Math.abs(result.height - h) < 1e-3)
    assert.deepEqual([result.depth, result.deep], [d, deep])
  }
  for (const fps of [24, 60, 144]) {
    const f = runFord()
    try {
      const receipts = input.offers.map((_, i) => f.enqueue(command(i, f.scope)))
      assert.deepEqual(
        receipts.flatMap((r, i) => (r === 'duplicate' ? [i + 1] : [])),
        expected.duplicateRaw,
      )
      const sample = command(5, f.scope)
      assert.throws(() => f.enqueue({ ...sample, body: { station: 'B' } }), /conflicting command body/)
      let last = 0
      for (let i = 1; last < due(124); i++) {
        const next = Math.min(due(124), Math.round((i * 1e6) / fps))
        f.advance(next - last, i % 2)
        last = next
      }
      while (f.advance(0, 3)) {}
      assert.deepEqual(f.tape.map(project), reference)
      assert.deepEqual(
        f.unread.map((e) => e.event),
        expected.events,
      )
      assert.equal(f.enqueue(sample), 'duplicate')
      assert.equal(f.advance(0), 0)
    } finally {
      f.close()
    }
  }
})

test('60 Hz sample closes on the inclusive edge and survives save before or after consumption', () => {
  for (const [at, tick] of expected.sampleCases)
    for (const after of [false, true]) {
      const f = runFord()
      try {
        for (let i = 1; i <= 11; i++) f.step(i)
        assert.deepEqual(f.offer(12, at), ['accepted', 'duplicate'])
        if (after) f.advance(due(tick) - due(119))
        const saved = f.save(),
          old = f.world.read()
        const c = runFord(json(saved), saved)
        try {
          assert.equal(c.world.read().tick, old.tick)
          assert.deepEqual(c.world.read().outputs, [])
          c.advance(due(124) - old.at)
          const acquired = c.tape
            .slice(1)
            .flatMap((v) => v.state.events.filter((e) => e[1] === 'collected'))
          assert.deepEqual(acquired, after ? [] : [[tick, 'collected', 'A']])
          assert.equal(c.unread.filter((e) => e.event[1] === 'collected').length, 1)
          assert.equal(c.enqueue(command(5, c.scope, at)), 'duplicate')
          assert.throws(() => c.enqueue(command(5, f.scope, at)))
        } finally {
          c.close()
        }
        const bad = json(saved)
        bad.commands.at(-1)!.body = { station: 'B' }
        assert.throws(() => runFord(bad, saved))
        assert.equal(f.world.read(), old)
      } finally {
        f.close()
      }
    }
})

// The renderer can start from the independent rows while the scheduler is being developed.
function supplied(row: Row): Commit {
  const { tick, scope, at, revision, work, stopped, ...state } = row
  const outputs = work.flatMap((port) => {
    const unit = port === 'pose' ? 'wheel' : port === 'state' ? 'rules' : 'weather'
    const events = state.events.flatMap(([, kind]) => {
      if (kind === 'enter' || kind === 'leave') return unit === 'wheel' ? ['contact'] : []
      return unit === 'rules' ? [kind] : []
    })
    return [port!, ...events].map((name) => ['ford', unit, name])
  })
  return {
    tick,
    scope,
    at,
    state,
    stopped,
    outputs: outputs.map((source, i) => ({
      clock: input.clock,
      scope,
      at,
      revision: revision - outputs.length + i + 1,
      source,
    })),
  }
}
async function replay(independent: boolean, reverse: boolean, compute: boolean) {
  const sim = independent ? null : runFord(undefined, undefined, reverse ? 'realtime' : 'virtual')
  const tape = sim?.tape ?? reference.map(supplied)
  const v = await displayFor(tape[0], sim ?? undefined, compute)
  const records = []
  let published = 0
  try {
    for (const [seq, [target, budget]] of input.frames.entries()) {
      if (seq && sim) {
        sim.step(seq, seq === 3 ? 0 : undefined)
        if (seq === 3) {
          assert.equal(sim.world.read().tick, 22)
          assert.equal(sim.advance(0, 1), 1)
        }
      }
      for (; published < target;) {
        const c = tape[++published]
        v.publish(c, effects(c))
      }
      const c = tape[target]
      const request = await v.request(seq, budget, c, reverse)
      const shown = take(await v.submit())
      const report = v.report(shown)
      assert.deepEqual(report.row, expected.display[seq])
      records.push({ ...report, pin: shown.inputStamp })
      const n = v.attempts.length
      assert.equal(take(await v.submit()).execution.notices.length, 0)
      const wrong = await v.display.render({ ...request, views: [...request.views].reverse() })
      assert.ok(!wrong.ok && wrong.error.code === 'render.frameIdentity')
      assert.equal(v.attempts.length, n)
    }
    assert.equal(v.attempts.length, 43)
    assert.deepEqual(
      v.accepted.map((e) => e.event),
      expected.events,
    )
    assert.deepEqual(v.accepted[0].location, [1.25, 0.2, 1.5])
    if (sim) {
      const rows = tape.map(project)
      assert.deepEqual(rows, reference)
      assert.deepEqual(
        tape.map((c) => c.outputs),
        reference.map((c) => supplied(c).outputs),
      )
      assert.deepEqual(sim.unread, [])
      if (reverse) record('realtime-requests', sim.requests)
      if (!reverse) {
        record('commands', sim.history)
        record('requests', sim.requests)
        record('commits', rows)
        record(
          'frames',
          records.map((r) => r.row),
        )
        record('submissions', records)
      }
    }
    return records.map((r) => r.row)
  } finally {
    v.close()
    sim?.close()
  }
}
test('recording views independently consume the published reference on both device paths', async () => {
  assert.deepEqual(await replay(true, false, true), await replay(true, true, false))
})
test('real scheduled commits reach both views, including a zero-budget entry', async () => {
  assert.deepEqual(await replay(false, false, true), await replay(false, true, false))
})

test('waterline save and resume, failed publication and precisely scoped submission retries', async () => {
  const branches = []
  const attempts = []
  for (const branch of input.branches) {
    const { id, seq } = branch
    const f = runFord()
    const v = await displayFor(f.world.read(), f)
    try {
      let tick = 0
      for (let i = 0; i < seq; i++) {
        if (i) f.step(i)
        for (; tick < input.frames[i][0];) {
          const c = f.tape[++tick]
          v.publish(c, effects(c))
        }
        await v.request(i, input.frames[i][1])
        v.report(take(await v.submit()))
      }
      f.step(seq)
      const current = f.world.read(),
        atTick = current.tick
      if (branch.wrongRevision !== undefined) {
        const n = v.attempts.length
        assert.throws(
          () => v.publish(current, effects(current), [branch.wrongRevision, 2, 3]),
          /surface revision mismatch/,
        )
        await assert.rejects(v.request(seq, 0, current), /wrong pin/)
        assert.equal(v.attempts.length, n)
        const kept = v.pinned(),
          stamp = v.publish(current, effects(current))
        branches.push({
          id,
          atTick,
          kept: [kept.tick, kept.stamp.revision],
          accepted: [],
          republish: [stamp.tick, stamp.stamp.revision],
        })
        assert.equal(v.publish(current).stamp.revision, 24)
        assert.throws(
          () => v.publish({ ...current, state: { ...current.state, collected: true } }),
          /render.inputConflict/,
        )
        const exact = await v.request(seq, 0)
        const stale = await v.display.render({ ...exact, committedThrough: due(22) })
        assert.ok(!stale.ok && stale.error.code === 'render.staleInput')
        assert.equal(v.attempts.length, n)
        v.report(take(await v.submit()))
        assert.equal(v.accepted.length, 1)
        continue
      }
      v.publish(current, effects(current))
      if (branch.newGeneration) {
        if (branch.accepted) {
          await v.request(seq, 0)
          v.report(take(await v.submit()))
        }
        const saved = f.save()
        assert.deepEqual(
          saved.unread.map((e) => e.tick),
          branch.accepted ? [] : [23],
        )
        const restored = runFord(json(saved), saved)
        const fresh = restored.world.read()
        const newView = await displayFor(fresh, restored)
        try {
          assert.deepEqual(fresh.outputs, [])
          await newView.request(0, 0)
          const first = take(await newView.submit())
          assert.deepEqual(newView.report(first).row, [0, 23, 1, 4, 0, 0, 0, 23, 3])
          restored.step(seq + 1)
          const next = restored.world.read()
          const pin = newView.publish(next, effects(next))
          assert.deepEqual(next.state.pending, [])
          assert.deepEqual(restored.unread, [])
          assert.equal(v.accepted.length + newView.accepted.length, 1)
          assert.throws(() => newView.publish(current))
          branches.push({
            id,
            atTick,
            first: [
              first.inputStamp.scope.generation,
              first.inputTick,
              first.inputStamp.revision,
              first.group.seq,
            ],
            rulePending: fresh.state.pending,
            feedbackPending: newView.accepted.map((e) => e.tick),
            next: [pin.tick, pin.stamp.revision],
          })
        } finally {
          newView.close()
          restored.close()
        }
        continue
      }
      const start = v.attempts.length
      const request = await v.request(seq, input.frames[seq][1])
      const r = await v.submit({
        stage: (branch.unknown ?? branch.rejectBefore)!,
        unknown: !!branch.unknown,
      })
      assert.ok(!r.ok && r.error.code === 'render.displayFrame')
      assert.equal(r.error.context.retry, !branch.unknown)
      const issued = v.attempts.slice(start)
      const accepted = issued.filter((a) => a.status === 'accepted')
      assert.deepEqual(
        r.error.context.submissions,
        accepted.map((a) => ({ view: a.stage === 'S' ? null : a.stage, submission: a.frame })),
      )
      assert.throws(() => f.save(), /unresolved frame/)
      const n = v.attempts.length
      const changed = await v.display.render({ ...request, views: [...request.views].reverse() })
      assert.ok(!changed.ok && changed.error.code === 'render.frameIdentity')
      if (branch.unknown) {
        assert.equal((await v.submit()).ok, false)
        assert.equal(v.attempts.length, n)
      } else {
        f.step(seq + 1)
        v.publish(f.world.read(), effects(f.world.read()))
        const shown = take(await v.submit())
        assert.equal(shown.inputTick, atTick)
        v.report(shown)
        assert.equal(v.accepted.filter((e) => e.event[1] === 'enter').length, 1)
      }
      assert.deepEqual(
        r.error.context.submissions,
        accepted.map((a) => ({ view: a.stage === 'S' ? null : a.stage, submission: a.frame })),
      )
      branches.push({
        id,
        atTick,
        accepted: accepted.map((a) => a.stage),
        unknown: issued.filter((a) => a.status === 'unknown').map((a) => a.stage),
        retry: v.attempts.slice(n).map((a) => a.stage),
      })
    } finally {
      attempts.push({ id, seq, attempts: v.attempts, consumed: v.accepted, pending: f.unread })
      v.close()
      f.close()
    }
  }
  record('attempts', attempts)
  assert.deepEqual(branches, expected.branches)
  record('branches', branches)
})

test('a skipped view consumes both shoreline edges at their original positions once', async () => {
  const f = runFord(),
    v = await displayFor(f.world.read(), f)
  try {
    for (let i = 1; i <= 6; i++) f.step(i)
    for (const c of f.tape.slice(1)) v.publish(c, effects(c))
    await v.request(0, 0)
    v.report(take(await v.submit()))
    take(await v.submit())
    assert.deepEqual(f.unread, [])
    // Repeat at the same simulation tick with a fresh display sequence.
    await v.request(1, 0)
    v.report(take(await v.submit()))
    assert.deepEqual(
      v.accepted.map((e) => [e.tick, e.location]),
      [
        [23, [1.25, 0.2, 1.5]],
        [26, [1.5, 0.2, 1.5]],
      ],
    )
  } finally {
    v.close()
    f.close()
  }
})

test('a new process carries only unconsumed feedback across contact and sample checkpoints', () => {
  const records = []
  for (const [tick, shown] of [
    [23, false],
    [23, true],
    [119, false],
    [120, false],
  ] as const) {
    const f = runFord()
    try {
      for (let i = 1; i <= (tick === 23 ? 3 : 11); i++) {
        f.step(i)
        if (tick !== 23 || shown) f.consume(f.unread.slice())
      }
      if (tick !== 23) {
        f.offer(12)
        if (tick === 120) f.advance(due(120) - due(119))
      }
      const saved = f.save()
      records.push({ tick, shown, saved })
      assert.throws(() => runFord({ ...json(saved), commands: [] }, saved))
    } finally {
      f.close()
    }
  }
  execFileSync(process.execPath, ['--import', 'tsx', 'tests/fixtures/ford-restore.mjs'], {
    input: JSON.stringify(records),
  })
})

test('a first sample after its closed boundary is late and never creates a collection', () => {
  const f = runFord()
  try {
    for (let i = 1; i <= 11; i++) f.step(i)
    f.advance(due(120) - due(119))
    assert.throws(() => f.enqueue(command(5, f.scope)), /execution.lateInput/)
    assert.equal(f.world.read().state.collected, false)
  } finally {
    f.close()
  }
})

test('water outside the mask is distinct from a zero depth on the shoreline', async () => {
  const c = supplied(reference[23])
  const outside: Commit = {
    ...c,
    state: { ...c.state, wheels: c.state.wheels.map(([id, x, z, h]) => [id, x, z, h, null, false]) },
  }
  const view = await displayFor(outside)
  try {
    await view.request(0, 0)
    view.report(take(await view.submit()))
  } finally {
    view.close()
  }
})
