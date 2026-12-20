import assert from 'node:assert/strict'
import test from 'node:test'
import { stringify } from 'yaml'
import {
  P,
  above,
  atomic,
  chance,
  compileGame,
  component,
  divide,
  emit,
  entity,
  event,
  every,
  game,
  gameSchema,
  guard,
  immuneWhen,
  increment,
  local,
  payload,
  ref,
  rule,
  seconds,
  when,
  withValue,
  type Output,
} from '../../../src/engine/composition/index.js'
import { cli, processRun } from './process.js'
import { fragment, invokeFragment } from './fragments.js'

const compose = ['compose', 'effect']
const condition = above(payload(), 0)
const reward = increment('tokens', 1)
const item = gameSchema.shape.entities.element.shape.rules.element.shape.effects.element
const stage = (body: unknown) =>
  game(entity('Gate', component('tokens', 0), when(event('open'), item.parse(body))))
const json = JSON.stringify

test('a guard skips its entire scope, while an immunity rejects the same request with the engine reason', async () => {
  const gated = async (mode: string, body: unknown) =>
    fragment([...compose, mode, '--stdin', '--with', 'positive.yaml'], {
      '-': body,
      'positive.yaml': condition,
    })
  const price = withValue('rate', divide(12, payload()), emit('price', local('rate')))
  const checked = await gated('guard', [price, reward])
  const blocked = await gated('immune-when', reward)
  assert.deepEqual(checked, guard(condition, price, reward))
  assert.deepEqual(blocked, immuneWhen(condition, reward))
  const trace: [string, boolean][] = []
  const first = compileGame(stage(checked)).create({
    onDecision: (x) => {
      if (x.kind === 'guard') trace.push([x.kind, x.accepted])
    },
  })
  const second = compileGame(stage(blocked)).create()
  try {
    assert.deepEqual(first.send('open', 0), [])
    assert.equal(first.read(ref('Gate', 'tokens')), 0)
    assert.deepEqual(
      first.send('open', 3).map((x) => x.value),
      [4],
    )
    assert.equal(first.read(ref('Gate', 'tokens')), 1)
    assert.deepEqual(trace, [
      ['guard', false],
      ['guard', true],
    ])
    const before = second.inspect()
    const refused = second.trySend('open', 3)
    assert.ok(!refused.ok)
    assert.equal(refused.error.code, 'effect.immune')
    assert.deepEqual(second.inspect(), before)
    second.send('open', 0)
    assert.equal(second.read(ref('Gate', 'tokens')), 1)
  } finally {
    first.dispose()
    second.dispose()
  }
  const out = processRun(
    [
      ...compose,
      'guard',
      '-f',
      'packages/cli/examples/cold.predicate.yaml',
      '--with',
      '-',
      '--pass-through',
    ],
    json(condition),
  )
  assert.equal(out.status, 1)
  assert.match(out.stderr, /cold\.predicate\.yaml/)
})

test('seeded choices resume from the saved random stream and match every later decision and output', async () => {
  const grit = emit('spark', 1)
  const gate = await fragment(
    [...compose, 'chance', '-f', 'reward.json', '--with', '-', '--probability', '0.4'],
    {
      'reward.json': reward,
      '-': grit,
    },
  )
  assert.deepEqual(gate, chance(P(0.4), reward, grit))
  const source = game(
    entity('Gate', component('tokens', 0), rule('spark', when(every(seconds(0.01)), item.parse(gate)))),
  )
  const decisions: unknown[] = [],
    outputs: Output[] = []
  const samples: number[] = []
  const run = compileGame(source).create({
    seed: 42,
    onEmit: (x) => outputs.push(x),
    onDecision: (x) => {
      decisions.push(x)
      if (x.kind === 'chance') samples.push(x.sample)
    },
  })
  try {
    const saved = cli(
      ['create', 'snapshot', '--stdin', '--seed', '42', '--at', '125ms'],
      0,
      stringify(source),
    ).value
    run.advanceToTick(125000)
    assert.deepEqual(saved, run.snapshot())
    const skip = { decisions: decisions.length, outputs: outputs.length }
    run.advanceToTick(750000)
    assert.equal(samples.length, 75)
    assert.ok(outputs.length > 0 && outputs.length < 75)
    assert.equal(outputs.length, samples.filter((x) => x < 0.4).length)
    const read = ['inspect', 'snapshot', '--stdin', '--tick', '750000', '--trace']
    const resumed = cli(read, 0, json(saved)).value
    assert.deepEqual(resumed.decisions, decisions.slice(skip.decisions))
    assert.deepEqual(resumed.outputs, outputs.slice(skip.outputs))
    assert.deepEqual(resumed.state, run.inspect())
    assert.deepEqual(cli(read, 0, json(saved)).value, resumed)
    const fresh = cli(
      ['simulate', 'game', '--stdin', '--seed', '42', '--at', '750ms', '--trace'],
      0,
      json(source),
    ).value
    assert.deepEqual(fresh.decisions, decisions)
    assert.deepEqual(fresh.outputs, outputs)
    assert.deepEqual(fresh.state, run.inspect())
  } finally {
    run.dispose()
  }
})

test('probability endpoints are exact, and invalid alternatives never reach an effect body', async () => {
  for (const p of [0, 1]) {
    const result = await fragment([...compose, 'chance', '--stdin', '--probability', String(p)], {
      '-': reward,
    })
    const run = compileGame(stage(result)).create()
    try {
      run.send('open')
      assert.equal(run.read(ref('Gate', 'tokens')), p)
    } finally {
      run.dispose()
    }
  }
  for (const [args, code] of [
    [['guard'], 'input.required'],
    [['immune-when'], 'input.required'],
    [['chance'], 'input.required'],
    [['chance', '--probability', '-0.01'], 'schema.invalid'],
    [['chance', '--probability', '1.01'], 'schema.invalid'],
    [['sequence', '--probability', '0.6'], 'input.conflict'],
    [['guard', '--with', 'bad.json', '--probability', '0.5'], 'input.conflict'],
  ] as const)
    assert.equal(cli([...compose, ...args, '--stdin'], 1, '{').error.code, code, args.join(' '))
  const bad = await invokeFragment([...compose, 'guard', '--stdin', '--with', 'condition.json'], {
    '-': reward,
    'condition.json': reward,
  })
  assert.ok(!bad.ok)
  assert.equal(bad.locations?.[0].file, 'condition.json')
  const unsupported = cli(['compile', 'game', '--stdin'], 1, json(stage(atomic(chance(P(0.2), reward)))))
  assert.equal(unsupported.error.code, 'atomic.unsupported')
})
