import test from 'node:test'
import assert from 'node:assert/strict'
import {
  attach,
  batch,
  compileGame,
  component,
  despawn,
  detach,
  emit,
  entity,
  event,
  game,
  increment,
  message,
  ref,
  seconds,
  spawn,
  system,
  matching,
  when,
  every,
  type Output,
  type Processor,
  type ProcessorNotice,
  type StructuralChange,
} from '../packages/engine/src/composition'
import { AbilityRuntime, attributeSet, contribution, gameplay } from '../packages/engine/src/gameplay'
import { counter, metricProcessor } from '../packages/engine/src/metrics'

/** The same processor without its declared links. Every edit then links and
 * validates the whole game, which is the reference for an edit in place. */
const undeclared = <T>(source: Processor<T>): Processor<T> => ({
  ...source,
  link: (...args) => ({ ...source.link(...args), requires: undefined }),
})
const abilities = AbilityRuntime.processor()
const book = metricProcessor('Book')
const archer = (id: string, power = 1) => entity(id, component('power', power), component('fired', 0))
const source = game(
  entity('Gate', component('opened', 0), when(event('open'), emit('batch', 2))),
  archer('Ash'),
  archer('Birch', 2),
  system(
    'Archery',
    matching('power', 'fired'),
    when(event('attack'), increment('fired', 1), emit('hit', ref('power'))),
    when(every(seconds(1)), emit('breath', 1)),
  ),
  gameplay({
    definitions: [
      attributeSet('Stores', { id: 'Fuel', base: 9 }),
      contribution('Heat', 'Fuel', -1, { duration: 4, period: 1 }),
    ],
    actors: [{ id: 'Kiln', attributes: ['Stores'] }],
    inputs: [{ entity: 'Gate', output: 'batch', actor: 'Kiln', event: 'Batch.Start' }],
    samples: [{ signal: ref('Orders', 'fuel'), actor: 'Kiln', attribute: 'Fuel' }],
  }),
  book.declare({
    owner: 'Ash',
    program: {
      version: 1,
      clock: 'simulation',
      scope: 'player',
      instruments: [counter('hits'), counter('own')],
      views: [
        { id: 'total', metric: 'hits', op: 'sum' },
        { id: 'mine', metric: 'own', op: 'sum' },
      ],
      alerts: [{ id: 'busy', view: 'total', threshold: 4, when: 'atLeast', once: true }],
    },
    collectors: [
      { output: 'hit', write: { kind: 'increment', metric: 'hits', value: 'output' } },
      { output: 'hit', entity: 'Ash', write: { kind: 'increment', metric: 'own' } },
    ],
    samples: [],
  }),
)
function open(declared: boolean) {
  const options = {
    processors: declared ? [abilities, book] : [undeclared(abilities), undeclared(book)],
  }
  const notices: ProcessorNotice[] = [],
    outputs: Output[] = []
  const run = compileGame(source, options).create({
    onNotice: (notice) => notices.push(notice),
    onEmit: (output) => outputs.push(output),
  })
  const kiln = run.processor(abilities).actor('Kiln')
  assert.equal(kiln.apply('Heat').status, 'Succeeded')
  return { run, notices, outputs }
}

test('Games with processors edit rows in place and keep every link they declare', () => {
  const live = open(true),
    reference = open(false)
  const edits: [StructuralChange[], string?][] = [
    [[spawn(archer('Cedar', 3))]],
    [[despawn('Gate')], 'gameplay.UnknownEntity'],
    [[despawn('Ash')], 'metrics.entity'],
    // The entity stays, but its last source of the output would not.
    [[detach('Ash', 'power')], 'metrics.output'],
    [[despawn('Birch')]],
    [[spawn(archer('Dune', 4)), batch(message('attack'))]],
    [[despawn('Ash'), spawn(archer('Ash', 5))]],
    [[spawn(entity('Orders', component('x', 0)))], 'processor.duplicateSample'],
    [[detach('Cedar', 'power')]],
    [[attach('Cedar', component('power', 2))]],
    [[despawn('Cedar'), despawn('Dune')]],
  ]
  for (const [index, [changes, problem]] of edits.entries()) {
    const [report, expected] = [live, reference].map(({ run }) => {
      const result = run.edit(changes)
      run.send('attack')
      run.send('open')
      run.advanceTo((index + 1) / 2)
      return result
    })
    assert.deepEqual(report, expected)
    assert.equal(report.ok ? undefined : report.error.code, problem)
    assert.deepEqual(live.run.snapshot(), reference.run.snapshot())
    assert.deepEqual(live.outputs, reference.outputs)
    assert.deepEqual(live.notices, reference.notices)
  }
  assert.ok(live.notices.length > 0)
  assert.deepEqual(live.run.structuralWork(), { revised: 7, relinked: { refused: 4 } })
  assert.deepEqual(reference.run.structuralWork(), { revised: 0, relinked: { processor: 11 } })
  for (const { run } of [live, reference]) run.dispose()
})
test('An output that any entity may emit follows its last source through edits', () => {
  const bell = (id: string) => entity(id, component('rung', 0), when(event('ring'), emit('toll', 1)))
  const declared = book.declare({
    owner: 'Tower',
    program: {
      version: 1,
      clock: 'simulation',
      scope: 'player',
      instruments: [counter('tolls')],
      views: [{ id: 'total', metric: 'tolls', op: 'sum' }],
      alerts: [],
    },
    collectors: [{ output: 'toll', write: { kind: 'increment', metric: 'tolls' } }],
    samples: [],
  })
  const run = compileGame(game(bell('Low'), bell('High'), entity('Tower'), declared), {
    processors: [book],
  }).create()
  const edit = (...changes: StructuralChange[]) => {
    const result = run.edit(changes)
    return result.ok ? 'ok' : result.error.code
  }
  assert.equal(edit(despawn('Low')), 'ok')
  assert.equal(edit(despawn('High')), 'metrics.output')
  // The source of a refused batch is not remembered as a living one.
  assert.equal(
    edit(spawn(bell('Mid')), despawn('High'), despawn('Tower'), despawn('Low')),
    'ecs.missing',
  )
  assert.equal(edit(despawn('High')), 'metrics.output')
  assert.equal(edit(spawn(bell('Mid')), despawn('High')), 'ok')
  assert.equal(edit(despawn('Mid')), 'metrics.output')
  run.send('ring')
  assert.equal(run.processor(book).read('total'), 1)
  run.dispose()
})
