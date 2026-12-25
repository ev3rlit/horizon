import assert from 'node:assert/strict'
import test from 'node:test'
import { z } from 'zod'
import {
  algebra,
  atomic,
  chance,
  compareReplays,
  compileGame,
  component,
  cue,
  emit,
  entity,
  event,
  game,
  increment,
  onError,
  P,
  payload,
  primitive,
  recover,
  ref,
  reject,
  replayFrames,
  rule,
  seconds,
  sequence,
  spawn,
  verifyReplay,
  wait,
  when,
  type Result,
  type ReplayFrame,
  type ReplayPlan,
  timeline,
} from '../packages/engine/src/composition'
import { compileScenario } from '../packages/engine/src/scenario'
import { clock, instant } from '../packages/engine/src/chrono'
import { declarationReader, declarationWriter } from '../packages/engine/src/authoring'

function unwrap<T>(result: Result<T>): T {
  if (!result.ok) assert.fail(JSON.stringify(result.error))
  return result.value
}

const route = game(
  entity(
    'Bell',
    component('rings', 0),
    rule(
      'locked',
      when(event('locked'), atomic(sequence(increment('rings', 100), reject('bell.locked')))),
    ),
    rule(
      'move',
      when(
        event('pull'),
        sequence(
          increment('rings', payload()),
          emit('ring', ref('rings')),
          wait(seconds(0.25)),
          emit('echo', ref('rings')),
        ),
      ),
    ),
    rule(
      'frozen',
      when(event('frost'), recover(reject('bell.frozen'), onError('bell.frozen', emit('crackle')))),
    ),
    rule('wind', when(event('gust'), chance(P(0.5), increment('rings', 10)))),
  ),
)
const make = () => ({
  seed: 94,
  through: 1,
  step: 0.5,
  samples: [1, 0.2, 0, 0.2000003],
  inputs: [
    cue(seconds(0), 'locked'),
    cue(seconds(0), 'pull', 3),
    cue(seconds(0.2), 'frost'),
    cue(seconds(0.75), 'gust'),
  ],
})
const rings = ref('Bell', 'rings')

test('A bound recording reuses input validation but each iterator owns its cursor, random streams and continuations', () => {
  const plan = compileGame(route)
  const source = make()
  const playback = unwrap(plan.replay(source))
  assert.ok(Object.isFrozen(playback.ir.inputs[1]))
  source.inputs[1].value = -60
  source.samples[1] = 0.3
  source.seed = 43
  assert.deepEqual(playback.ir, make())
  const a = playback.frames(),
    b = playback.frames()
  const first = a.next().value as ReplayFrame
  assert.equal(first.error?.code, 'bell.locked')
  assert.equal(first.state.values['Bell.rings'], 0)
  const second = a.next().value as ReplayFrame
  assert.equal(second.tick, 0)
  assert.equal(second.state.values['Bell.rings'], 3)
  assert.deepEqual(
    second.outputs.map((x) => [x.name, x.value]),
    [['ring', 3]],
  )
  assert.deepEqual(b.next().value, first)
  const complete = [first, second, ...a]
  assert.deepEqual([first, ...b], complete)
  assert.deepEqual(
    complete.map((x) => x.tick),
    [0, 0, 200000, 250000, 500000, 750000, 1000000],
  )
  assert.equal(complete[2].diagnostics[0].code, 'bell.frozen')
  assert.deepEqual(
    complete.flatMap((x) => x.outputs.map((e) => e.name)),
    ['ring', 'crackle', 'echo'],
  )
  assert.equal(complete[5].decisions[0].kind, 'chance')
  assert.deepEqual(complete, [...replayFrames(route, make())])
  assert.deepEqual(compareReplays(playback, playback), verifyReplay(route, make()))
  assert.deepEqual(unwrap(compareReplays(playback, playback)), {
    frames: 7,
    outputs: 3,
    errors: 2,
    interruptions: 1,
    decisions: 1,
  })
  for (const format of ['json', 'yaml'] as const) {
    const text: string = unwrap(declarationWriter(format)(playback.ir))
    const reopened: ReplayPlan = unwrap(declarationReader((doc) => plan.replay(doc))[format](text))
    assert.deepEqual([...reopened], complete)
  }
})

test('Disposal, live writes, structural changes and rewinding a prepared run remain private', () => {
  const playback = unwrap(compileGame(route).replay(make()))
  const heard: string[] = []
  const left = playback.prepare({ onEmit: (e) => heard.push(e.name) })
  const right = unwrap(playback.tryPrepare())
  assert.deepEqual(right.snapshot(), left.snapshot())
  assert.equal(left.tryAdvanceTo(0).ok, false)
  assert.equal(left.replayCursor, 1)
  assert.equal(right.replayCursor, 0)
  left.advanceTo(0)
  const branch = left.snapshot()
  left.send('pull', 5)
  assert.equal(left.read(rings), 8)
  assert.ok(left.rollback(branch).ok)
  assert.equal(left.read(rings), 3)
  assert.ok(left.edit(spawn(entity('Tower', component('height', 3)))).ok)
  left.dispose()
  assert.deepEqual(heard, ['ring', 'ring'])
  assert.equal(right.tryAdvanceTo(0).ok, false)
  right.advanceTo(0)
  assert.deepEqual(right.snapshot(), branch)
  right.advanceTo(1)
  assert.deepEqual(right.inspect(), [...playback].at(-1)!.state)
  right.dispose()
  assert.equal(playback.ir.inputs[1].value, 3)
})

test('A custom operation binds once for the shared plan while independent verification compiles twice', () => {
  let count = 0
  const stamp = primitive({
    id: 'travel.fare',
    version: 1,
    parameters: ['zones'],
    options: z.number(),
    bind(rate) {
      count++
      return (zones) => rate * zones
    },
  })
  const options = { algebra: algebra(stamp) }
  const source = game(
    entity('Coach', component('coins', 0), when(event('fare'), increment('coins', stamp(7, payload())))),
  )
  const spec = { through: 1, inputs: [cue(seconds(0.3), 'fare', 2)] }
  const plan = compileGame(source, options)
  const replay = unwrap(plan.replay(spec))
  for (let i = 0; i < 10; i++) assert.equal([...replay].at(-1)!.state.values['Coach.coins'], 14)
  assert.equal(count, 1)
  assert.ok(verifyReplay(source, spec, options).ok)
  assert.equal(count, 3)
})

test('A replay specification is data before schema access and receives stable absolute failure paths', () => {
  const plan = compileGame(route)
  let calls = 0
  const source = make()
  Object.defineProperty(source.inputs[1], 'event', {
    get() {
      calls++
      return 'pull'
    },
    enumerable: true,
  })
  const checked = verifyReplay(route, source)
  assert.equal(calls, 0)
  assert.ok(!checked.ok)
  assert.deepEqual(checked.error.path, ['inputs', 1, 'event'])
  for (const [spec, code, path] of [
    [source, 'declaration.value', ['inputs', 1, 'event']],
    [{ through: 2, inputs: [cue(seconds(1), 'nowhere')] }, 'input.event', ['inputs', 0]],
    [
      { through: 2, inputs: [cue(seconds(1), 'pull'), cue(seconds(0), 'pull')] },
      'schema.invalid',
      ['inputs', 1, 'at'],
    ],
    [{ through: 2, step: 0 }, 'schema.invalid', ['step']],
    [{ through: 2, samples: [1, NaN] }, 'schema.invalid', ['samples', 1]],
    [{ through: 2, inputs: new Array(0xffffffff) }, 'declaration.limit', ['inputs']],
  ] as const) {
    const result = plan.replay(spec)
    assert.ok(!result.ok)
    assert.equal(result.error.code, code)
    assert.deepEqual(result.error.path, path)
    assert.equal(calls, 0)
  }
  const empty = unwrap(
    plan.replay({ through: 0, inputs: undefined, step: undefined, seed: undefined, samples: undefined }),
  )
  assert.deepEqual(empty.ir, { through: 0, inputs: [], samples: [], seed: 0 })
  assert.equal([...empty].length, 1)
})

test('A fixed set of inputs composes with multiple sample grids, but cannot replace the seed or inputs through a grid', () => {
  const { seed, inputs, ...timing } = make()
  const plan = compileGame(route)
  const bound = unwrap(plan.withInputs({ seed, inputs }))
  const primary = unwrap(bound.replay(timing))
  const sparse = unwrap(bound.replay({ through: 1 }))
  assert.equal(primary.ir.inputs, bound.ir.inputs)
  assert.equal(sparse.ir.inputs, bound.ir.inputs)
  assert.deepEqual([...primary], [...unwrap(plan.replay(make()))])
  assert.equal(
    [...sparse].some((f) => f.tick === 500000),
    false,
  )
  assert.deepEqual([...primary].at(-1), [...sparse].at(-1))
  // @ts-expect-error A sampling declaration cannot replace a bound input seed.
  const wrong = bound.replay({ through: 1, seed: 0 })
  assert.ok(!wrong.ok)
  assert.equal(wrong.error.code, 'schema.invalid')
  assert.equal(bound.tryCreate().ok, false)
  const fresh = bound.prepare()
  assert.equal(fresh.replayCursor, 0)
  fresh.dispose()
})

test('Compiled scenarios expose the same bound inputs and retain the original zero-time interruption', () => {
  const { seed, inputs, ...sampling } = make()
  const scenario = compileScenario({
    kind: 'scenario',
    version: 1,
    game: route,
    clock: clock(instant('2026-12-15T03:00:00Z')),
    seed,
    inputs,
  })
  const linked = unwrap(scenario.replay(sampling))
  assert.deepEqual([...linked], [...replayFrames(route, make())])
  assert.deepEqual(linked.ir.inputs, scenario.ir.inputs)
  assert.deepEqual(scenario.tryCreate(), linked.tryCreate())
  const prepared = scenario.prepare()
  assert.equal(prepared.replayCursor, 0)
  prepared.dispose()
})

test('A running timeline owns its authored cues even when the editor mutates the original score before rewind', () => {
  const score = { game: route, inputs: [cue(seconds(0.1), 'pull', 3)], bindings: [] }
  const player = timeline(score, 91)
  try {
    assert.equal(player.read(1, rings), 3)
    score.inputs[0].value = 35
    score.inputs.push(cue(seconds(0.3), 'pull', 1))
    assert.deepEqual(player.recording(), [cue(seconds(0.1), 'pull', 3)])
    assert.equal(player.read(0, rings), 0)
    assert.equal(player.read(1, rings), 3)
  } finally {
    player.dispose()
  }
})
