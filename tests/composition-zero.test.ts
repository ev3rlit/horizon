import test from 'node:test'
import assert from 'node:assert/strict'
import { z } from 'zod'
import { parse, stringify } from 'yaml'
import {
  algebra,
  batch,
  boost,
  compileGame,
  component,
  cue,
  derive,
  divide,
  emit,
  entity,
  event,
  field,
  game,
  gameTick,
  gameTime,
  local,
  message,
  multiply,
  numberInput,
  payload,
  primitive,
  ref,
  seconds,
  sequence,
  set,
  wait,
  when,
  withValue,
  type Output,
  type Result,
} from '../packages/engine/src/composition'

function read<T>(result: Result<T>) {
  if (!result.ok) assert.fail(JSON.stringify(result.error))
  return result.value
}
const detect = (v: number) => (Object.is(v, -0) ? -1 : 1)
const sign = primitive({
  id: 'sample.sign',
  version: 1,
  parameters: ['value'],
  options: z.null(),
  bind: () => detect,
})
const flip = primitive({
  id: 'sample.flip',
  version: 1,
  parameters: ['value'],
  options: z.null(),
  bind: () => (x) => -x,
})
const units = field('units', numberInput(-10, 10))
const holding = local('holding')
const value = ref('Shop', 'balance')
const options = { algebra: algebra(sign, flip) }
const shop = game(
  entity(
    'Shop',
    component('balance', 3),
    when(event('set'), set(value, payload())),
    when(event('check'), emit('checked', sign(null, value))),
    when(
      event('buy', units),
      withValue(
        holding,
        payload(units),
        sequence(
          wait(seconds(0.1)),
          emit('units', sign(null, payload(units))),
          emit('quote', sign(null, holding)),
        ),
      ),
    ),
  ),
)

test('Direct input, queued records and waiting expressions have one zero before and after JSON transport', () => {
  const plan = compileGame(shop, options)
  const run = plan.create()
  run.send('set', -0)
  const input = Object.freeze({ units: -0 })
  run.send('buy', input)
  const queue = read(run.eventBuffer())
  read(queue.push('buy', input))
  read(queue.append(batch(message('buy', input))))
  const pending = read(queue.pending())
  assert.deepEqual(pending, JSON.parse(JSON.stringify(pending)))
  read(queue.drain())
  assert.ok(Object.is(input.units, -0))
  const checkpoint = run.snapshot()
  const packed = JSON.parse(JSON.stringify(checkpoint))
  assert.equal(run.send('check')[0].value, 1)
  assert.equal(run.read(value), 0)
  assert.deepEqual(checkpoint, packed)
  for (const state of [checkpoint, packed]) {
    const log: Output[] = []
    const restored = plan.restore(state, { onEmit: (x) => log.push(x) })
    restored.send('check')
    restored.advanceTo(0.1)
    assert.deepEqual(
      log.map((x) => x.value),
      Array(7).fill(1),
    )
  }
  const inputs = [cue(seconds(0), 'set', -0), cue(seconds(0.05), 'buy', input)]
  const trace = read(plan.replay({ inputs, through: 0.2 }))
  const exported = read(plan.replay({ inputs: JSON.parse(JSON.stringify(inputs)), through: 0.2 }))
  assert.deepEqual([...trace], [...exported])
})

test('Negative zero from arithmetic, constants, host reads and operation results cannot change another operation', () => {
  const source = game(
    entity(
      'Shop',
      component('balance', -0),
      derive('raw', multiply(-1, value)),
      when(
        event('run'),
        emit('initial', sign(null, value)),
        emit('literal', sign(null, -0)),
        emit('folded', sign(null, multiply(0, -1))),
        emit('return', sign(null, flip(null, payload()))),
        emit('tiny', sign(null, divide(-Number.MIN_VALUE, 2))),
        emit('debit', sign(null, multiply(-1, payload()))),
        emit('quotient', sign(null, divide(payload(), -2))),
        emit('asIs', multiply(-1, payload())),
        emit('flipped', flip(null, payload())),
      ),
    ),
  )
  const decoder = JSON.parse(JSON.stringify(source))
  for (const doc of [source, decoder, parse(stringify(source, { aliasDuplicateObjects: false }))]) {
    const plan = compileGame(doc, options)
    const run = plan.create()
    assert.deepEqual(
      run.send('run', 0).map((x) => x.value),
      [1, 1, 1, 1, 1, 1, 1, 0, 0],
    )
    assert.equal(run.read(ref('Shop', 'raw')), 0)
    const arithmetic = read(plan.formula('Shop', multiply(0, -1)))
    assert.equal(read(arithmetic.evaluate(run)), -0)
    assert.equal(read(read(plan.formula('Shop', sign(null, value))).evaluate({ read: () => -0 })), 1)
    assert.deepEqual(plan.ir, decoder)
  }
})

test('A previous checkpoint may contain explicit negative zeros in columns, modifiers, inputs or continuations', () => {
  const plan = compileGame(
    game(
      entity(
        'Shop',
        component('balance', 1),
        component('tax', 0),
        when(
          event('buy', units),
          withValue(
            holding,
            payload(units),
            sequence(
              wait(seconds(0.1)),
              emit('quote', sign(null, holding)),
              emit('price', sign(null, payload(units))),
              emit('state', sign(null, value)),
            ),
          ),
        ),
        when(event('fee'), boost('tax', 0, seconds(1))),
      ),
    ),
    options,
  )
  const run = plan.create({ inputs: [cue(seconds(0.5), 'buy', { units: 1 })] })
  run.send('fee')
  run.send('buy', { units: 0 })
  const state = structuredClone(run.snapshot())
  state.base[0] = -0
  state.modifiers[0].layers[0].amount = -0
  state.inputs[0].value = { units: -0 }
  for (const node of state.flow.nodes) {
    if (node.kind === 'binding') node.value = -0
    if ('payload' in node) node.payload = { units: -0 }
  }
  const raw: Output[] = [],
    viaJson: Output[] = []
  const copy = plan.restore(state, { onEmit: (x) => raw.push(x) })
  const other = plan.restore(JSON.parse(JSON.stringify(state)), { onEmit: (x) => viaJson.push(x) })
  assert.deepEqual(copy.snapshot(), other.snapshot())
  copy.advanceTo(0.6)
  other.advanceTo(0.6)
  assert.deepEqual(raw, viaJson)
  assert.deepEqual(
    raw.map((x) => x.value),
    [1, 1, 1, 1, 1, 1],
  )
  assert.ok(Object.is(state.base[0], -0))
})

test('An emitted change carries the same zero as the derived column', () => {
  const plan = compileGame(
    game(
      entity(
        'Shop',
        component('balance', 1),
        derive('debt', multiply(-1, value)),
        when(event('empty'), set(value, 0)),
      ),
    ),
  )
  const seen: number[] = []
  const run = plan.create({
    onChange: (x) => {
      if (x.target === 'Shop.debt') seen.push(x.after)
    },
  })
  run.send('empty')
  assert.equal(seen.at(-1), 0)
  assert.equal(run.read(ref('Shop', 'debt')), 0)
})

test('A zero-time checkpoint preserves the origin of the clock and a zero seed', () => {
  const plan = compileGame(
    game(
      entity(
        'Clock',
        when(
          event('read'),
          emit('seconds', sign(null, gameTime())),
          emit('ticks', sign(null, gameTick())),
        ),
      ),
    ),
    options,
  )
  const saved = structuredClone(plan.create({ seed: -0 }).snapshot())
  assert.equal(saved.seed, 0)
  saved.tick = -0
  saved.seed = -0
  const restored = plan.restore(saved)
  assert.deepEqual(
    restored.send('read').map((x) => x.value),
    [1, 1],
  )
  assert.deepEqual(restored.snapshot(), JSON.parse(JSON.stringify(saved)))
})

test('Option data and direct binding use portable numbers without changing author-owned data', () => {
  const sample = primitive({
    id: 'sample.options',
    version: 1,
    parameters: [],
    options: z.strictObject({ samples: z.array(z.strictObject({ n: z.number() })) }),
    bind:
      ({ samples }) =>
      () =>
        detect(samples[0].n),
  })
  const data = { samples: [{ n: -0 }] }
  const declared = sample(data)
  const raw = { ...declared, options: data }
  const setup = game(entity('A', derive('y', raw)))
  const plan = compileGame(setup, { algebra: algebra(sample) })
  assert.equal(plan.create().read(ref('A', 'y')), 1)
  assert.equal(read(sample.operation.tryBind(data))(), 1)
  assert.ok(Object.is(data.samples[0].n, -0))
  assert.deepEqual(plan.ir, JSON.parse(JSON.stringify(plan.ir)))
})
