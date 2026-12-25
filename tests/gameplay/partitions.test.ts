import test from 'node:test'
import assert from 'node:assert/strict'
import {
  game,
  component,
  boost,
  seconds,
  entity,
  event,
  emit,
  when,
  ref,
  spawn,
  despawn,
  compileGame,
  restoreGame,
  type Game,
  type Processor,
} from '../../packages/engine/src/composition/index.js'
import {
  gameplay,
  AbilityRuntime,
  attributeSet,
  contribution,
  type OperationDiagnostic,
} from '../../packages/engine/src/gameplay/index.js'

const ledger: Game = {
  version: 1,
  entities: [],
  systems: [],
  processors: [{ id: 'Ledger', version: 1, parameters: null }],
}
const counter: Processor<{ mark(): number }> = {
  id: 'Ledger',
  version: 1,
  link() {
    return {
      dependencies: { reads: [], writes: [], emits: [] },
      open(host) {
        const commands = host.commands()
        return {
          api: { mark: () => commands.run(() => {}).operationId },
          save: () => null,
          dispose() {},
        }
      },
    }
  },
}
const kiln = gameplay({
  definitions: [attributeSet('Stores', { id: 'Fuel', base: 3 }), contribution('Refill', 'Fuel', 1)],
  actors: [{ id: 'Kiln', attributes: ['Stores'] }],
})
test('the run owns command order even with no ability declarations', () => {
  const plan = compileGame(ledger, { processors: [counter] })
  const run = plan.create()
  assert.equal(run.processor(counter).mark(), 1)
  const save = run.snapshot()
  assert.equal(save.commandSequence, 1)
  assert.ok(!run.rollback({ ...save, commandSequence: undefined }).ok)
  assert.ok(!run.rollback({ ...save, commandSequence: -1 }).ok)
  const copy = plan.restore(JSON.parse(JSON.stringify(save)))
  assert.equal(copy.processor(counter).mark(), run.processor(counter).mark())
  run.dispose()
  copy.dispose()
})
test('a client of the shared command stream can appear before or after gameplay', () => {
  for (const source of [game(ledger, kiln), game(kiln, ledger)]) {
    const seen: OperationDiagnostic[] = []
    const abilities = AbilityRuntime.processor({}, { diagnostics: { observe: (d) => seen.push(d) } })
    const options = { processors: [abilities, counter] }
    const run = compileGame(source, options).create()
    const mark = run.processor(counter).mark()
    const paid = run.processor(abilities).actor('Kiln').apply('Refill')
    assert.equal(paid.status, 'Succeeded')
    assert.equal(paid.operationId, mark + 1)
    assert.ok(seen.some((d) => d.operationId === mark))
    const save = run.snapshot()
    const copy = restoreGame(save, {}, options)
    assert.equal(copy.processor(counter).mark(), run.processor(counter).mark())
    assert.equal(run.rollback(save).ok, true)
    assert.equal(run.processor(counter).mark(), save.commandSequence! + 1)
    assert.equal(run.processor(abilities).actor('Kiln').read('Fuel'), 4)
    run.dispose()
    copy.dispose()
  }
})
const sample = ref('Orders', 'fuel')
const source = game(
  entity('Gate', when(event('open'), emit('batch', 2))),
  gameplay({
    definitions: [
      attributeSet('Stores', { id: 'Fuel', base: 3 }),
      contribution('Heat', 'Fuel', -1, { duration: 4, period: 1 }),
    ],
    actors: [{ id: 'Kiln', attributes: ['Stores'] }],
    inputs: [{ entity: 'Gate', output: 'batch', actor: 'Kiln', event: 'Batch.Start' }],
    samples: [{ signal: sample, actor: 'Kiln', attribute: 'Fuel' }],
  }),
)
const abilities = AbilityRuntime.processor()
const options = { processors: [abilities] }
for (const [reason, change] of [
  ['gameplay.UnknownEntity', despawn('Gate')],
  ['processor.duplicateSample', spawn(entity('Orders'))],
] as const)
  test('structural edits preserve processor bindings · ' + reason, () => {
    const live = compileGame(source, options).create()
    const actor = live.processor(abilities).actor('Kiln')
    assert.equal(actor.apply('Heat').status, 'Succeeded')
    const heard: number[] = []
    actor.events.subscribe('Batch', (e) => {
      heard.push(Number(e.payload))
    })
    const before = live.snapshot()
    const invalid = live.edit(change)
    assert.ok(!invalid.ok)
    assert.equal(invalid.error.code, reason)
    assert.deepEqual(live.snapshot(), before)
    assert.equal(live.edit(spawn(entity('Banner'))).ok, true)
    assert.equal(live.processor(abilities).actor('Kiln'), actor)
    live.send('open')
    assert.deepEqual(heard, [2])
    const copy = restoreGame(live.snapshot(), {}, options)
    for (const run of [live, copy]) {
      run.advanceTo(2)
      assert.equal(run.readSample(sample), 1)
      run.dispose()
    }
  })

test('a notification failure in an actor port is reported after all committed outputs are delivered', () => {
  const host: number[] = []
  const run = compileGame(source, options).create({ onEmit: (o) => host.push(o.value) })
  const actor = run.processor(abilities).actor('Kiln')
  const calls: number[] = []
  const failed = actor.events.subscribe('Batch', () => {
    throw Error('broken bell')
  })
  assert.equal(failed.status, 'Succeeded')
  actor.events.subscribe('Batch', (e) => {
    calls.push(Number(e.payload))
  })
  const sent = run.trySend('open')
  assert.ok(!sent.ok)
  assert.equal(sent.error.code, 'delivery.failed')
  assert.equal(sent.error.context.committed, true)
  assert.deepEqual(calls, [2])
  assert.deepEqual(host, [2])
  if (failed.status === 'Succeeded') failed.value()
  run.send('open')
  assert.deepEqual(calls, [2, 2])
  run.dispose()
})
test('a failed processor never prevents later output or cleanup, including on rollback', () => {
  const broken: Processor<null> = {
    id: 'Ledger',
    version: 1,
    link: () => ({
      dependencies: { reads: [], writes: [], emits: [] },
      open: () => ({
        api: null,
        output() {
          throw Error('broken delivery')
        },
        save: () => null,
        dispose() {
          throw Error('broken release')
        },
      }),
    }),
  }
  const opts = { processors: [broken, abilities] }
  const run = compileGame(game(ledger, source), opts).create()
  const instance = run.processor(abilities)
  const unit = instance.actor('Kiln')
  const calls: number[] = []
  unit.events.subscribe('Batch', (e) => {
    calls.push(Number(e.payload))
  })
  const sent = run.trySend('open')
  assert.ok(!sent.ok)
  assert.deepEqual(calls, [2])
  const before = run.snapshot()
  unit.apply('Heat')
  run.advanceTo(1)
  const back = run.rollback(before)
  assert.ok(!back.ok)
  assert.equal(back.error.context.committed, true)
  assert.equal(back.error.code, 'processor.dispose')
  assert.equal(instance.resources().owners, 0)
  const next = run.processor(abilities)
  assert.notEqual(next, instance)
  assert.deepEqual(run.snapshot(), before)
  assert.throws(() => run.dispose(), /processor.dispose/)
  assert.equal(next.resources().owners, 0)
  run.dispose()
})
test('a pure magnitude cannot re-enter the enclosing simulation even if its result is ignored', () => {
  let attempt = () => {}
  const proc = AbilityRuntime.processor(
    {},
    {
      extensions: {
        magnitudes: {
          'test.effect': {
            validate() {},
            calculate() {
              attempt()
              return 1
            },
          },
        },
      },
    },
  )
  const gameWithHook = game(
    entity('Gate', when(event('open'), emit('batch', 2))),
    gameplay({
      definitions: [
        attributeSet('Stores', { id: 'Fuel', base: 3 }),
        contribution('Probe', 'Fuel', {
          kind: 'Custom',
          extension: { kind: 'MagnitudeCalculation', id: 'test.effect', version: 1, parameters: {} },
        }),
      ],
      actors: [{ id: 'Kiln', attributes: ['Stores'] }],
    }),
  )
  const calls: number[] = []
  const run = compileGame(gameWithHook, { processors: [proc] }).create({
    onEmit: (e) => calls.push(e.value),
  })
  const unit = run.processor(proc).actor('Kiln')
  const save = run.snapshot()
  for (const fn of [
    () => run.trySend('open'),
    () => run.edit(spawn(entity('Crate'))),
    () => run.tryAdvanceToTick(100),
    () => run.rollback(save),
    () => run.dispose(),
  ]) {
    attempt = fn
    const r = unit.apply('Probe')
    assert.equal(r.failures[0]?.code, 'MutationDuringCalculation')
    assert.equal(unit.read('Fuel'), 3)
    assert.equal(run.tick, 0)
    assert.equal(run.processor(proc).actor('Kiln'), unit)
    assert.deepEqual(calls, [])
  }
  run.dispose()
})

test('a removed destination does not swallow the same signal on a surviving actor', () => {
  const receivers = gameplay({
    definitions: [],
    actors: ['First', 'Second'].map((id) => ({ id, attributes: [] })),
    inputs: ['First', 'Second'].map((actor) => ({
      entity: 'Press',
      output: 'page',
      actor,
      event: 'Page.Printed',
    })),
  })
  const run = compileGame(
    game(entity('Press', when(event('print'), emit('page', 7))), receivers),
    options,
  ).create()
  const api = run.processor(abilities)
  const seen: number[] = []
  api.actor('First').dispose()
  api.actor('Second').events.subscribe('Page', (e) => {
    seen.push(Number(e.payload))
  })
  const sent = run.trySend('print')
  assert.ok(!sent.ok)
  assert.equal(sent.error.context.committed, true)
  assert.deepEqual(seen, [7])
  assert.equal(sent.error.cause?.cause?.code, 'gameplay.MissingActor')
  run.dispose()
})

test('one failed time commit cannot leave later owners at a stale clock', () => {
  const broken: Processor<null> = {
    id: 'Ledger',
    version: 1,
    link: () => ({
      dependencies: { reads: [], writes: [], emits: [] },
      open: () => ({
        api: null,
        prepare: () => () => {
          throw Error('unavailable peripheral')
        },
        save: () => null,
        dispose() {},
      }),
    }),
  }
  const run = compileGame(game(ledger, source), { processors: [broken, abilities] }).create()
  const actor = run.processor(abilities).actor('Kiln')
  actor.apply('Heat')
  const result = run.tryAdvanceTo(2)
  assert.ok(!result.ok)
  assert.equal(run.tick, 2000000)
  assert.equal(actor.read('Fuel'), 1)
  assert.equal(result.error.context.committed, true)
  assert.equal(result.error.context.id, 'Ledger')
  run.advanceTo(2)
  assert.equal(actor.read('Fuel'), 1)
  run.dispose()
})

test('committed modifier expiry still notifies its reader on a processor delivery failure', () => {
  const cart = entity('Cart', component('speed', 3), when(event('go'), boost('speed', 2, seconds(1))))
  const run = compileGame(game(cart, source), options).create()
  const actor = run.processor(abilities).actor('Kiln')
  actor.apply('Heat')
  const speeds: number[] = []
  run.subscribe(ref('Cart', 'speed'), (x) => speeds.push(x))
  run.send('go')
  const handle = actor.observe(() => {
    throw Error('observer')
  })
  assert.equal(handle.status, 'Succeeded')
  const failure = run.tryAdvanceTo(1)
  assert.ok(!failure.ok)
  assert.equal(failure.error.code, 'delivery.failed')
  assert.equal(actor.read('Fuel'), 2)
  assert.deepEqual(speeds, [5, 3])
  if (handle.status === 'Succeeded') handle.value()
  run.advanceTo(1)
  assert.deepEqual(speeds, [5, 3])
  run.dispose()
})

test('shutdown observer errors are surfaced even through the enclosing simulation', () => {
  for (const external of [false, true]) {
    const run = compileGame(source, options).create()
    const api = run.processor(abilities)
    api.actor('Kiln').observe((notice) => {
      if (notice.tag === 'SystemDisposed') throw Error('broken cleanup')
    })
    if (external) {
      assert.throws(() => run.dispose(), /processor.dispose/)
    } else {
      const result = api.dispose()
      assert.equal(result.status, 'Succeeded')
      assert.equal(result.notificationErrors.length, 1)
    }
    assert.equal(api.status, 'Disposed')
    assert.equal(api.resources().owners, 0)
    run.dispose()
  }
})
