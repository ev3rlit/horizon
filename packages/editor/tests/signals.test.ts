import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { defineWorld } from '../../../src/engine/world'
import { compileGame } from '../../../src/engine/composition/simulation'
import { defineWorkspace } from '../src/model/workspace'
import { Editor } from '../src/model/editor'
import { inspectSignals, connectionState } from '../src/model/signals'
import source from '../../../examples/studio/worlds/01-boreal.json' with { type: 'json' }
import sample from '../../../docs/features/spatial-editor/boreal.workspace.json' with { type: 'json' }
const good = readFileSync(new URL('../../cli/examples/gravity.signals.yaml', import.meta.url), 'utf8')
const broken = good.replace(/^ *- \{ kind: remap.*$/m, '')
test('a rejected connection still exposes both endpoints, units and component definitions without compiling a game', () => {
  const { source, result, links } = inspectSignals(broken)
  assert.ok(!result.ok)
  assert.equal(result.error.code, 'unit.mismatch')
  assert.equal(links.length, 2)
  const line = links[0]
  assert.equal(line.invalid, true)
  assert.equal(links[1].invalid, false)
  assert.equal(line.inputs[0].name, 'Audio.level')
  assert.equal(line.target.name, 'Body.gravity')
  assert.equal(line.inputs[0].unit, 'normalized')
  assert.equal(line.target.unit, 'm/s2')
  assert.equal(line.target.clock, 'physics')
  assert.deepEqual(line.inputs[0].definition, ['game', 'entities', 0, 'components', 0, 'id'])
  assert.deepEqual(line.target.definition, ['game', 'entities', 2, 'components', 0, 'id'])
  assert.deepEqual(line.inputs[0].path, ['bindings', 0, 'signal', 'source'])
  const point = source.diagnose(result.error)[0]
  assert.equal(point.start.line, 41)
  assert.equal(point.start.column, 22)
  assert.equal(inspectSignals('bad: [').links.length, 0)
  assert.equal(inspectSignals('kind: signals').links.length, 0)
})
test('an ID match cannot masquerade as the installed rule and reconnect restores the exact edited YAML', async () => {
  const e = new Editor(defineWorkspace(sample), defineWorld(source), async () => {})
  const text = good.replace('initial: 0.5', 'initial: 0.25')
  const a = inspectSignals(text).result,
    b = inspectSignals(good).result
  assert.ok(a.ok && b.ok)
  const state = () => connectionState(e.game.world, a.value.game.ir)
  assert.equal(state(), 'new')
  e.addTool('signals')
  e.text('signals-1', 'yaml', text)
  assert.ok((await e.connect('signals-1', good)).ok)
  assert.equal(state(), 'installed')
  assert.equal(connectionState(e.game.world, b.value.game.ir), 'collision')
  const once = e.game.world
  await e.travelGame('undo')
  assert.equal(state(), 'new')
  assert.ok((await e.connect('signals-1', good)).ok)
  assert.deepEqual(e.game.world, once)
  const game = compileGame(e.game.world.simulation!.game).create()
  game.advanceTo(1)
  assert.equal(game.read({ kind: 'ref', entity: 'Body', component: 'gravity' }), 6.5)
})
