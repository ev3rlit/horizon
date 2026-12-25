import test from 'node:test'
import assert from 'node:assert/strict'
import { Editor } from '../src/model/editor'
import { defineWorld } from '../../../src/engine/world'
import { defineWorkspace } from '../src/model/workspace'
import { compileGame } from '../../../src/engine/composition/simulation'
import { gameCommand } from '../src/panels/game'
import {
  ref,
  entity,
  game,
  component,
  derive,
  rule,
  when,
  event,
  increment,
  multiply,
  field,
  payload,
  emit,
} from '../../../src/engine/composition/dsl'
import { integerInput } from '../../../src/engine/composition/argument'
import source from '../../../examples/studio/worlds/01-boreal.json' with { type: 'json' }
import reference from '../../../docs/features/spatial-editor/boreal.workspace.json' with { type: 'json' }
function setup() {
  const target = (id: string) =>
    entity(
      id,
      component('Life', 100),
      derive('Twice', multiply(ref('Life'), 2)),
      rule('getHit', when(event('hit'), increment('Life', -20), emit('hurt'))),
      rule(
        'repair',
        when(event('restore', field('n', integerInput(1, 4))), increment('Life', payload('n'))),
      ),
    )
  const world = defineWorld({
    ...source,
    simulation: { game: game(target('Red'), target('Blue')), bindings: [] },
  })
  return new Editor(defineWorkspace(reference), world, async () => {})
}
test('two runtime views use a single recording and editing does not change the running revision', async () => {
  const e = setup()
  const independent = compileGame(e.game.world.simulation!.game).create()
  const first = e.addTool('runtime-inspector'),
    second = e.addTool('runtime-inspector')
  assert.ok(first.ok && second.ok)
  const run = e.playback
  assert.ok(run.command(e.game, { kind: 'start' }).ok)
  assert.equal(run.read('Red', 'Life'), 100)
  const send = { kind: 'send', entity: 'Red', event: 'hit', value: 1 }
  assert.ok(run.command(e.game, send).ok)
  independent.send('hit', 1, 'Red')
  assert.equal(run.read('Red', 'Life'), independent.read(ref('Red', 'Life')))
  assert.equal(run.read('Blue', 'Life'), 100)
  assert.equal(run.read('Red', 'Twice'), 160)
  assert.equal(run.metrics().inputs, 1)
  assert.equal(run.metrics().subscriptions, 2)
  assert.equal(run.recent.filter((x) => x.kind === 'output').length, 1)
  assert.equal(e.game.revision, 0)
  const command = gameCommand(e.game, {
    kind: 'component',
    owner: 'Red',
    replace: 'Life',
    value: component('Life', 55),
  })
  assert.ok((await e.edit([command])).ok)
  assert.equal(run.baseline?.revision, 0)
  assert.equal(run.read('Red', 'Life'), 80)
  assert.ok(run.command(e.game, { kind: 'restart' }).ok)
  assert.equal(run.read('Red', 'Life'), 100)
  assert.equal(run.metrics().inputs, 0)
  assert.ok(run.command(e.game, { kind: 'latest' }).ok)
  assert.equal(run.read('Red', 'Life'), 55)
  assert.equal(run.baseline?.revision, 1)
  for (let i = 0; i < 10; i++) {
    assert.ok(run.command(e.game, { kind: 'restart' }).ok)
    assert.equal(run.metrics().subscriptions, 2)
  }
  assert.ok(e.layout([{ kind: 'close', id: first.value }]).ok)
  assert.equal(run.metrics().subscriptions, 2)
  assert.ok(e.layout([{ kind: 'close', id: second.value }]).ok)
  assert.equal(run.metrics().subscriptions, 0)
  assert.equal(run.baseline, undefined)
})
test('schema failures and missing events leave state, recording and disk declarations intact', () => {
  const e = setup(),
    run = e.playback
  const original = JSON.stringify(e.game.world)
  assert.ok(run.command(e.game, { kind: 'start' }).ok)
  const command = { kind: 'send', entity: 'Blue', event: 'restore' }
  for (const invalid of [
    { kind: 'shell', value: 'invalid' },
    { ...command, event: 'oops' },
    { ...command, entity: 'missing', value: { n: 3 } },
    { ...command, value: { n: -1 } },
    { ...command, value: { n: 1.5 } },
    { ...command, value: { n: 2, z: 3 } },
    { ...command, value: 2 },
  ]) {
    assert.ok(!run.command(e.game, invalid).ok)
    assert.equal(run.metrics().inputs, 0)
    assert.equal(run.read('Blue', 'Life'), 100)
  }
  assert.ok(run.command(e.game, { ...command, value: { n: 3 } }).ok)
  assert.equal(run.metrics().inputs, 1)
  assert.equal(run.read('Blue', 'Life'), 103)
  assert.equal(run.read('Red', 'Life'), 100)
  run.command(e.game, { kind: 'stop' })
  assert.equal(run.metrics().subscriptions, 0)
  assert.equal(JSON.stringify(e.game.world), original)
  assert.throws(() => run.read('Blue', 'Life'))
})

import { problems } from '../src/panels/problems'
import { ruleDraft } from '../src/panels/forms'
test('a linked error selects the missing operand even when the engine reports the whole rule', () => {
  const e = setup()
  const id = e.addTool('rule-editor')
  assert.ok(id.ok)
  const rule = e.game.world.simulation!.game.entities[0].rules[0]
  const source = JSON.stringify(rule, null, 2).replaceAll('"Life"', '"badTarget"')
  e.form(id.value, { ...ruleDraft('Red', 'Life', rule), source })
  const [problem] = problems(e)
  assert.equal(problem.field, '규칙 원문')
  assert.ok(problem.range)
  assert.equal(source.slice(...problem.range), '"badTarget"', JSON.stringify(problem))
})
