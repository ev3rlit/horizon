import assert from 'node:assert/strict'
import test from 'node:test'
import { ref, type Output } from '../packages/engine/src/composition'
import { compileNetwork } from '../packages/engine/src/network'
import { hosting } from '../packages/engine/src/public'
import { arena, duel, submit } from './world-hosting/duel'
import { take } from './world-hosting/h2-fixed'
import match from './world-hosting/h2-manual.json' with { type: 'json' }

const { seed, roomId, hz, decisionSteps, initial, decisions } = match
const health = [initial[1], initial[4]]
const entry = { type: 'match', roomId, seed }
const fields = match.fields.map((name) => {
  const [entity, key] = name.split('.')
  return ref(entity, key)
})
const event = ({ name, time, value }: Output) => [Math.round(time * 1e6), name, value]
const at = (step: number) => Number((2_000_000n * BigInt(step) + BigInt(hz)) / (2n * BigInt(hz)))

// The fixture contains only role-local actions and public observations.
// Derive the same states from game events alone, without a hosting controller.
function direct() {
  const outputs: Output[] = []
  const game = compileNetwork(duel(false, health)).game.create({ seed, onEmit: (o) => outputs.push(o) })
  const observations: number[][] = []
  try {
    assert.deepEqual(
      fields.map((f) => game.read(f)),
      initial,
    )
    for (const d of decisions) {
      const move = d.left.find((a) => a.id === 'move')?.value ?? 0
      for (let i = 0; i < decisionSteps; i++) {
        take(game.trySend('walk', move, 'Walker'))
        if (!i && d.left.some((a) => a.id === 'fireAda')) {
          if (d.right.length) take(game.trySend('duelHit', { arrowAda: 1, arrowBo: 2 }, 'duelHit'))
          else {
            const fired = game.trySend('arrowAda', 1, 'Bo')
            assert.deepEqual([fired.ok ? 'applied' : fired.error.code], d.fireResults)
          }
        }
        game.advanceToTick(at(d.after + i + 1))
        observations.push(fields.map((f) => game.read(f)))
      }
      assert.deepEqual(observations.at(-1), d.observation)
      assert.deepEqual(outputs.splice(0).map(event), d.events)
    }
    return observations
  } finally {
    game.dispose()
  }
}

type Intent = { sequence: number; id: string; value?: number }
function row(player: hosting.CommandConnection, actions: Intent[]) {
  return {
    participantId: player.scope.participantId,
    actions: actions.map((a) => submit(player, a.sequence, a.id, a.value)),
  }
}

function run(reverse: boolean, observations: number[][]) {
  const outputs: Output[] = []
  const group = take(
    arena('manual', false, health).openGroup([entry], {
      onOutput: ({ output }) => outputs.push(output),
    }),
  )
  try {
    const { commands, control, watch } = take(group.room(roomId))
    const ada = take(commands.join('left', 'Ada')),
      bo = take(commands.join('right', 'Bo'))
    const viewer = take(watch('camera', 'Viewer'))
    const view = hosting.spectatorView(viewer)
    function inspect(steps: number) {
      const frame = take(viewer.poll(view.after))
      take(view.accept(frame))
      assert.deepEqual([frame.point.steps, frame.point.positionUs], [steps, at(steps)])
      assert.deepEqual(
        fields.map((f) => view.read(f)),
        steps ? observations[steps - 1] : initial,
      )
    }
    inspect(0)
    for (const d of decisions) {
      const { number, after } = d
      const rows = [row(ada, d.left), row(bo, d.right)]
      const request = { number, after, rows: reverse ? rows.toReversed() : rows }
      if (!after) {
        const start = take(control.record())
        const wait = take(control.decide({ ...request, rows: rows.slice(0, 1) }))
        assert.deepEqual(wait, { number, status: 'waiting', steps: 0, positionUs: 0 })
        const denied = control.decide({ ...request, rows: [rows[0], row(bo, d.left)] })
        assert.ok(!denied.ok && denied.error.code === 'network.authority')
        assert.deepEqual(take(control.record()), start)
        for (const p of [ada, bo])
          assert.equal(take(commands.inspect(p.scope.participantId)).acceptedThrough, 0)
        inspect(0)
        assert.deepEqual(outputs, [])
      }
      const head = take(control.decide(request, reverse ? 1 : decisionSteps))
      if (reverse) {
        assert.equal(head.status, 'budget')
        inspect(after + 1)
        assert.deepEqual(take(control.decide(request)), head)
        assert.deepEqual(take(control.resume(number, 0)), head)
      }
      const done = reverse ? take(control.resume(number, decisionSteps - 1)) : head
      const steps = after + decisionSteps
      assert.deepEqual(done, { number, status: 'completed', steps, positionUs: d.atUs })
      assert.deepEqual(take(control.decide(request)), done)
      assert.deepEqual(take(control.resume(number)), done)
      inspect(steps)
      assert.deepEqual(outputs.splice(0).map(event), d.events)
      const block = take(control.record()).steps.slice(after)
      assert.equal(block.length, decisionSteps)
      for (const [i, s] of block.entries()) {
        assert.deepEqual(
          [s.inputUs, s.positionUs, s.values],
          [at(after + i), at(after + i + 1), observations[after + i]],
        )
        const fire = s.applied.filter((a) => a.id !== 'move')
        assert.deepEqual(
          fire.map((a) => a.rejection ?? 'applied'),
          i ? [] : d.fireResults,
        )
        assert.equal(s.finals.length, i ? 0 : d.left.length + d.right.length)
      }
    }
    return take(control.record())
  } finally {
    take(group.close())
  }
}

test('H2-C · replay the seed 71 manual reference with both seat orders, incomplete rows and lost replies', () => {
  const observations = direct()
  const full = run(false, observations)
  const split = run(true, observations)
  assert.deepEqual(
    full.steps.map((s) => s.applied),
    split.steps.map((s) => s.applied),
  )
  // Verification runs in its own room, disconnected from any real delivery.
  const group = take(arena('manual', false, health).openGroup([entry]))
  try {
    const replay = take(take(group.room(roomId)).control.replay(JSON.parse(JSON.stringify(split))))
    assert.deepEqual(
      replay.steps.map((s) => s.values),
      observations,
    )
    assert.deepEqual(
      replay.steps.flatMap((s) => s.outputs.map(event)),
      decisions.flatMap((d) => d.events),
    )
  } finally {
    take(group.close())
  }
})
