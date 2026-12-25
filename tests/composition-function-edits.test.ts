import test from 'node:test'
import assert from 'node:assert/strict'
import { z } from 'zod'
import {
  add,
  attach,
  below,
  choose,
  compileGame,
  component,
  derive,
  despawn,
  detach,
  emit,
  entity,
  event,
  every,
  functions,
  game,
  increment,
  invoke,
  lambda,
  local,
  matching,
  multiply,
  onError,
  payload,
  randomBetween,
  randomInteger,
  recover,
  records,
  ref,
  seconds,
  set,
  spawn,
  system,
  when,
  withValue,
  type EngineIssue,
  type Output,
  type Processor,
  type StructuralChange,
} from '../packages/engine/src/composition/index.js'

const notes = records('Notes', 1, z.strictObject({}))
/** A processor that checks the structure without saying what it needs makes
 * every edit link the whole game. That result is the reference. */
const relinking: Processor<object> = {
  ...notes,
  link: (...args) => ({ ...notes.link(...args), validateStructure() {} }),
}
const bat = (id: string, hp: number) =>
  entity(
    id,
    component('hp', hp),
    component('luck', 0),
    derive('danger', invoke('scaled', ref('hp'), 2)),
    when(event('scare'), invoke('hurt', multiply(payload(), 2))),
  )
const wall = (id: string) => entity(id, component('hp', 50))
const source = game(
  functions({
    scaled: lambda(['amount', 'rate'], multiply(local('amount'), local('rate'))),
    severity: lambda(['amount'], choose(below(ref('hp'), 5), 0, invoke('scaled', local('amount'), 1))),
    hurt: lambda(
      ['amount'],
      [
        increment('hp', multiply(-1, invoke('severity', local('amount')))),
        emit('hurt', local('amount')),
      ],
    ),
    weak: lambda([], below(ref('hp'), 8)),
  }),
  bat('Ada', 40),
  wall('Gate'),
  system(
    'Luck',
    matching('luck', 'hp'),
    when(
      every(seconds(1)),
      withValue('roll', randomInteger(1, add(ref('hp'), 6)), set('luck', local('roll'))),
      withValue('gust', randomBetween(0, 1), emit('gust', local('gust'))),
      withValue('bite', randomInteger(0, 1), invoke('hurt', local('bite'))),
    ),
    when(invoke('weak'), emit('faint', ref('hp'))),
    // An empty range is refused before the draw, and the rule recovers.
    when(
      event('gamble'),
      recover(
        withValue('stake', randomInteger(10, ref('hp')), emit('won', local('stake'))),
        onError('random.range', emit('broke', ref('hp'))),
      ),
    ),
  ),
  notes.declare({}),
)
function open(processor: Processor<object>) {
  const outputs: Output[] = [],
    problems: EngineIssue[] = []
  const plan = compileGame(source, { processors: [processor] })
  const run = plan.create({
    seed: 7,
    onEmit: (output) => outputs.push(output),
    onError: (problem) => problems.push(problem),
  })
  return { plan, run, outputs, problems }
}

test('Functions, choices and random draws keep their meaning through edits in place', () => {
  const live = open(notes),
    reference = open(relinking)
  const broken = (id: string, ...rule: Parameters<typeof when>) =>
    spawn(entity(id, component('hp', 1), when(...rule)))
  const edits: [StructuralChange[], string?][] = [
    [[spawn(bat('Bea', 12))]],
    [[spawn(bat('Cy', 9)), spawn(wall('Fence'))]],
    [[broken('Lost', event('scare'), invoke('unknown'))], 'function.missing'],
    [[broken('Short', event('scare'), invoke('hurt'))], 'function.arity'],
    [[broken('Wrong', event('scare'), invoke('scaled', 1, 2))], 'function.result'],
    [[despawn('Ada')]],
    [[spawn(bat('Ada', 30)), despawn('Fence')]],
    [[detach('Bea', 'luck')]],
    [[attach('Bea', component('luck', 3))]],
    [[attach('Gate', component('luck', 0))]],
    [[despawn('Cy'), despawn('Gate')]],
  ]
  for (const [index, [changes, problem]] of edits.entries()) {
    const [report, expected] = [live, reference].map(({ run }) => {
      const result = run.edit(changes)
      run.send('scare', 1)
      run.send('gamble')
      run.advanceTo((index + 1) * 1.5)
      return result
    })
    assert.deepEqual(report, expected)
    assert.equal(report.ok ? undefined : report.error.code, problem)
    const saved = live.run.snapshot()
    assert.deepEqual(saved, reference.run.snapshot())
    assert.deepEqual(live.outputs, reference.outputs)
    assert.deepEqual(live.problems, reference.problems)
    // The save keeps the calls the author wrote, and continues alike.
    assert.ok(JSON.stringify(saved.game.entities).includes('"invoke"'))
    assert.deepEqual(live.run.graph, compileGame(live.run.ir, { processors: [notes] }).graph)
  }
  for (const name of ['hurt', 'faint', 'won', 'broke'])
    assert.ok(
      live.outputs.some((output) => output.name === name),
      name,
    )
  assert.deepEqual(live.run.structuralWork(), { revised: 8, relinked: { refused: 3 } })
  assert.deepEqual(reference.run.structuralWork(), { revised: 0, relinked: { processor: 11 } })
})

test('A game that was edited in place restores and continues with the same draws', () => {
  const { run } = open(notes)
  run.edit(spawn(bat('Bea', 25)), despawn('Ada'))
  run.advanceTo(3)
  const saved = JSON.parse(JSON.stringify(run.snapshot()))
  const plan = compileGame(run.ir, { processors: [notes] })
  const copy = plan.restore(saved)
  for (const branch of [run, copy]) {
    const result = branch.edit(spawn(bat('Dot', 20)))
    assert.ok(result.ok)
    branch.advanceTo(8)
  }
  assert.deepEqual(copy.snapshot(), run.snapshot())
  assert.ok(run.read(ref('Dot', 'luck')) > 0)
})
