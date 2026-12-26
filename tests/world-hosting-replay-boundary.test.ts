import assert from 'node:assert/strict'
import test from 'node:test'
import type { hosting } from '../packages/engine/src/public'
import { arena, submit } from './world-hosting/duel'
import { take } from './world-hosting/h2-fixed'

const entry = { type: 'match', roomId: 'Match', seed: 71 }
const plan = arena('manual')

function open() {
  const group = take(plan.openGroup([entry]))
  return { group, ...take(group.room(entry.roomId)) }
}
function players(commands: hosting.CommandHost) {
  const left = take(commands.join('left', 'Ada'))
  const right = take(commands.join('right', 'Bo'))
  const rows = [left, right].map((p) => ({ participantId: p.scope.participantId, actions: [] }))
  return { left, rows }
}

test('H2-C · a zero-budget decision with two neutral seats is still an open reservation', () => {
  const source = open()
  const partial: hosting.InputRecord[] = []
  let done: hosting.InputRecord
  try {
    const { rows } = players(source.commands)
    const { decide, resume, record } = source.control
    assert.equal(take(decide({ number: 1, after: 0, rows })).status, 'completed')
    const closed = take(record())
    const decision = { number: 2, after: 12, rows }
    assert.equal(take(decide(decision, 0)).status, 'budget')
    partial.push(take(record()))
    assert.deepEqual(partial[0].pending, [])
    assert.deepEqual(partial[0].steps, closed.steps)
    assert.notDeepEqual(partial[0], closed)
    assert.equal(take(resume(2, 1)).steps, 13)
    partial.push(take(record()))
    assert.equal(take(resume(2, 11)).steps, 24)
    done = take(record())
    for (const tape of partial) assert.deepEqual(tape.pendingDecision, decision)
    assert.equal(done.pendingDecision, undefined)
  } finally {
    take(source.group.close())
  }
  const copy = open()
  try {
    for (const tape of partial) {
      const result = copy.control.replay(JSON.parse(JSON.stringify(tape)))
      assert.ok(!result.ok && result.error.code === 'hosting.unsupported')
      assert.equal(take(copy.control.record()).steps.length, 0)
    }
    for (const key of ['steps', 'inputUs', 'positionUs', 'decisionEnd'] as const) {
      const steps = done.steps.map((r, i) => (i === 2 ? { ...r, [key]: -1 } : r))
      const mismatch = copy.control.replay({ ...done, steps })
      assert.ok(!mismatch.ok && mismatch.error.code === 'hosting.divergence')
      assert.deepEqual(mismatch.error.path, ['steps', 2, key])
    }
    const { decisionEnd: _, ...withoutEnd } = done.steps[1]
    const missing = copy.control.replay({
      ...done,
      steps: [done.steps[0], withoutEnd, ...done.steps.slice(2)],
    })
    assert.ok(!missing.ok && missing.error.code === 'hosting.divergence')
    assert.deepEqual(missing.error.path, ['steps', 1, 'decisionEnd'])
    assert.equal(take(copy.control.replay(done)).steps.length, 24)
  } finally {
    take(copy.group.close())
  }
})

test('H2-C · a duplicate admission is not a second reservation for the same command', () => {
  const source = open()
  let tape: hosting.InputRecord
  try {
    const { left, rows } = players(source.commands)
    take(
      source.control.decide({
        number: 1,
        after: 0,
        rows: [{ ...rows[0], actions: [submit(left, 1, 'fireAda')] }, rows[1]],
      }),
    )
    tape = take(source.control.record())
  } finally {
    take(source.group.close())
  }
  const first = tape.steps[0]
  const command = first.admissions.at(-1)!
  assert.ok(command.kind === 'submit')
  const extra = { ...first, admissions: [...first.admissions, { ...command, order: 2 }] }
  const copy = open()
  try {
    const result = copy.control.replay({ ...tape, steps: [extra, ...tape.steps.slice(1)] })
    assert.ok(!result.ok && result.error.code === 'hosting.divergence')
    assert.deepEqual(result.error.path, ['steps', 0, 'admissions'])
    assert.equal(take(copy.control.record()).steps.length, 0)
    assert.deepEqual(take(copy.control.replay(tape)).steps[0].outputs, first.outputs)
  } finally {
    take(copy.group.close())
  }
})

test('H2-C · a full 100 seconds of confirmed steps can be replayed with one data budget per step', () => {
  const source = open()
  let tape: hosting.InputRecord
  try {
    const { rows } = players(source.commands)
    for (let i = 0; i < 1000; i++) take(source.control.decide({ number: i + 1, after: i * 12, rows }))
    tape = take(source.control.record())
  } finally {
    take(source.group.close())
  }
  const copy = open()
  try {
    const oversized = { ...tape.steps[0], values: Array(250001).fill(0) }
    const rejected = copy.control.replay({ ...tape, steps: [oversized] })
    assert.ok(!rejected.ok && rejected.error.code === 'declaration.limit')
    assert.deepEqual(rejected.error.path, ['steps', 0, 'values'])
    const result = take(copy.control.replay(tape))
    assert.equal(result.steps.length, 12000)
    assert.equal(result.steps.at(-1)?.positionUs, 100000000)
    assert.deepEqual(result.steps.at(-1), tape.steps.at(-1))
  } finally {
    take(copy.group.close())
  }
})
