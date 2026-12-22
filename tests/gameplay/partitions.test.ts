import test from 'node:test'
import assert from 'node:assert/strict'
import {
  game,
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
} from '../../src/engine/composition/index.js'
import {
  gameplay,
  AbilityRuntime,
  attributeSet,
  contribution,
  type OperationDiagnostic,
} from '../../src/engine/gameplay/index.js'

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
