import test from 'node:test'
import assert from 'node:assert/strict'
import { input, pattern } from 'everlight-engine'
import type { Result } from 'everlight-engine/result'

function take<T>(r: Result<T>) {
  if (!r.ok) assert.fail(JSON.stringify(r.error))
  return r.value
}
const move = input.action('Move', { type: 'vector2', aggregate: 'move' })
const run = input.action('Run', { type: 'boolean', aggregate: 'any' })
const stick = 'gamepad.LeftStick',
  shift = 'keyboard.ShiftLeft',
  key = 'keyboard.KeyR'
const plan = take(
  input.compile(
    input.define({
      actions: [move, run],
      contexts: [
        input.context('Player', {
          mappings: [
            input.bind('move', stick, move),
            input.bind('hold', shift, run, pattern.hold({ us: 10 })),
            input.bind('run', key, run),
          ],
        }),
      ],
    }),
  ),
)
const open = (authorize: NonNullable<input.Options['authorize']>) =>
  take(input.open(plan, { authorize, record: true, trace: true }))
const sample = (sequence: number, atUs: number, channel: string, value: unknown, sourceId = 'Bot') => ({
  sourceId,
  sourceEpoch: 1,
  sequence,
  atUs,
  channel,
  value,
})
const phases = (s: input.Session) => take(s.read()).map((e) => [e.phase, e.atUs])

for (const kind of ['raw', 'semantic'] as const)
  test(
    'I12/I16 · ' + kind + ' grant lost after accepting a release cancels once, even on isolated replay',
    () => {
      let allowed = true
      const s = open(() => allowed)
      function submit(sequence: number, atUs: number, value: number[]) {
        const { channel, ...base } = sample(sequence, atUs, stick, value)
        return take(
          kind === 'raw' ? s.injectRaw({ ...base, channel }) : s.inject({ ...base, actionId: 'Move' }),
        )
      }
      submit(1, 1, [0.5, 0])
      take(s.advance(1))
      submit(2, 3, [0, 0])
      allowed = false
      const report = take(s.advance(4))
      assert.deepEqual(s.state('Move')?.value, [0, 0])
      assert.deepEqual(
        report.events.map((e) => [e.phase, e.atUs, e.reason]),
        [['canceled', 3, 'forbidden']],
      )
      assert.equal(s.diagnostics().outstanding, 0)
      assert.ok(s.trace().some((t) => t.kind === 'invalidated' && t.reason === 'input.forbidden'))
      take(s.advance(5))
      assert.deepEqual(phases(s), [
        ['started', 1],
        ['triggered', 1],
        ['canceled', 3],
      ])
      const tape = JSON.parse(JSON.stringify(s.recording()))
      assert.deepEqual(take(input.replay(plan, tape, { authorize: () => true })), take(s.read()))
      assert.equal(input.replay(plan, tape, { authorize: () => false }).ok, false)
      allowed = true
      submit(3, 6, [0, 0])
      submit(4, 7, [0.25, 0])
      take(s.advance(7))
      assert.equal(s.state('Move')?.lifetime, 2)
    },
  )
test('I05/I12 · expiry wins a hold deadline without any new sample', () => {
  const s = open((request) => request.atUs < 11)
  take(s.injectRaw(sample(1, 1, shift, true)))
  take(s.advance(1))
  take(s.advance(11))
  assert.deepEqual(phases(s), [
    ['started', 1],
    ['canceled', 11],
  ])
  assert.equal(s.diagnostics().nextDue, null)
  assert.deepEqual(take(input.replay(plan, s.recording(), { authorize: () => true })), take(s.read()))
})
test('I10/I12 · one denied channel leaves physical and other authorized contributions intact', () => {
  let lost = false
  const s = open((q) => {
    if (lost && q.channel === key) throw Error('provider offline')
    return true
  })
  take(s.injectRaw(sample(1, 1, key, true)))
  take(s.injectRaw(sample(2, 2, stick, [0.5, 0])))
  take(s.submit(sample(1, 3, key, true, 'Keyboard')))
  take(s.advance(3))
  lost = true
  take(s.advance(4))
  assert.equal(s.state('Run')?.contributors.length, 1)
  assert.equal(s.state('Run')?.active, true)
  assert.deepEqual(s.state('Move')?.value, [0.5, 0])
  take(s.submit(sample(2, 5, key, false, 'Keyboard')))
  take(s.advance(5))
  assert.equal(take(s.read()).at(-1)?.phase, 'completed')
})
test('I12 · denied admission has no immediate effect, idle evaluation releases a held intent', () => {
  let allowed = true
  const s = open(() => allowed)
  const press = { sourceId: 'Bot', sourceEpoch: 1, actionId: 'Run', value: true, sequence: 1, atUs: 0 }
  take(s.inject(press))
  take(s.advance(0))
  allowed = false
  const denied = s.inject({ ...press, sequence: 2, atUs: 1, value: false })
  assert.equal(denied.ok ? null : denied.error.code, 'input.forbidden')
  assert.equal(s.state('Run')?.active, true)
  take(s.advance(10))
  assert.deepEqual(phases(s), [
    ['started', 0],
    ['triggered', 0],
    ['canceled', 10],
  ])
  assert.equal(s.state('Run')?.active, false)
})
test('I12 · a denial of the queued release itself cannot strand a pressed action', () => {
  let rejectSecond = false
  const s = open((q) => !rejectSecond || q.sequence !== 2)
  take(s.injectRaw(sample(1, 1, key, true)))
  take(s.advance(1))
  take(s.injectRaw(sample(2, 3, key, false)))
  rejectSecond = true
  take(s.advance(3))
  assert.deepEqual(phases(s), [
    ['started', 1],
    ['triggered', 1],
    ['canceled', 3],
  ])
})
test('I12 · losing the injected modifier cancels a chord owned by a physical mouse', () => {
  const p = take(
    input.compile(
      input.define({
        actions: [run],
        contexts: [
          input.context('Player', {
            mappings: [input.bind('chord', 'mouse.Left', run, pattern.chord(shift))],
          }),
        ],
      }),
    ),
  )
  let allowed = true
  const s = take(input.open(p, { authorize: () => allowed }))
  take(s.injectRaw(sample(1, 1, shift, true)))
  take(s.submit(sample(1, 2, 'mouse.Left', true, 'Mouse')))
  take(s.advance(2))
  allowed = false
  take(s.advance(3))
  assert.deepEqual(phases(s), [
    ['started', 2],
    ['triggered', 2],
    ['canceled', 3],
  ])
})
