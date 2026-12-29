import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { declarationReader, readModelProjectSync } from 'everlight-engine/authoring'
import { compileGame, ref } from 'everlight-engine/composition'
import { compileModelProject, openModelProject } from 'everlight-engine/modeling'
import { createLiveGame } from 'everlight-engine/live'
import { editDocument, restore } from 'everlight-engine/ui/authoring'
import { ui } from 'everlight-engine/ui'
import * as module from './arena.game.ts'
const read = (name) => readFileSync(name, 'utf8')
function unwrap(r) {
  assert(r.ok, JSON.stringify(r.error))
  return r.value
}
const plan = module.plan()
const reader = declarationReader(compileGame)
for (const fresh of [reader.json(read('arena.game.json')), reader.yaml(read('arena.game.yaml')), plan]) {
  assert.deepEqual(fresh.ir, plan.ir)
  for (const path of [
    ['entities', 0, 'components', 1, 'value'],
    ['entities', 0, 'rules', 0, 'effects', 0, 'value', 'right'],
  ]) {
    const source = fresh.declarationOf(path)
    assert.equal(source.calls.length, 2)
    assert.deepEqual(source.path, ['functions', 'scaled', 'body'])
  }
  for (const [damage, hp, power] of [
    [10, 70, 210],
    [7, 79, 237],
  ]) {
    const run = fresh === plan ? module.create() : fresh.create()
    assert.equal(run.read(ref('Hero', 'hp')), 100)
    run.send('hit', damage)
    assert.deepEqual([run.read(ref('Hero', 'hp')), run.read(ref('Hero', 'power'))], [hp, power])
    run.dispose()
  }
}
const saved = JSON.parse(read('arena.checkpoint'))
const restored = createLiveGame('arena', { source: plan.ir, checkpoint: saved })
assert.equal(restored.observe().hp, 50)
restored.close()
const game = createLiveGame('arena', { source: plan.ir })
game.apply({
  baseRevision: 0,
  patch: [{ op: 'replace', path: '/functions/critical/bound/rate', value: 2 }],
})
game.execute({ operation: { kind: 'event', id: 'hit', value: 10 } })
assert.deepEqual(game.observe().observed.Hero, { hp: 80, power: 160 })
game.close()
console.log('LR10–11 · installed JSON, YAML and TS · 70/210, 79/237, re-edited 80/160, restored 50')
const source = unwrap(readModelProjectSync({ packageText: read('talus.model.package') }))
const open = (src) =>
  unwrap(
    openModelProject(unwrap(compileModelProject(src)), { scope: { id: src.root.id, generation: 2 } }),
  )
const doc = open(source)
unwrap(doc.edit({ bedLength: 1580 }))
const state = doc.read()
assert.equal(state.source.root.groups.length, 27)
assert.equal(state.model.artifact.instances.length, 200)
assert.equal(state.model.dimensions.rear, 1750)
const bars = state.model.artifact.instances.filter((i) => state.model.parts.get(i.id)?.id === 'bedBars')
assert.deepEqual(
  bars.map((i) => Math.round(i.matrix[11] * 1000)),
  [1500, 2380],
)
const independent = open(
  unwrap(readModelProjectSync({ entry: state.source.entry, files: state.source.files })),
)
assert.equal(independent.read().source.digest, state.source.digest)
for (const bar of bars) assert.deepEqual(unwrap(independent.locate(bar.id)), unwrap(doc.locate(bar.id)))
doc.dispose()
independent.dispose()
const bike = open(unwrap(readModelProjectSync({ packageText: read('ember.model.package') })))
assert.equal(bike.read().model.artifact.instances.length, 112)
assert.equal(bike.read().values.saddleHeight, 815)
unwrap(bike.edit({ lampHeight: 880 }))
assert.deepEqual(bike.read().model.rebuilt, ['lamp'])
assert.equal(bike.read().values.saddleHeight, 815)
bike.dispose()
console.log('EMBER · independent package · 112 placements · saddle 815 · lamp 880')
const bundle = JSON.parse(read('paired.ui.package'))
const lock = {
  catalog: bundle.catalog,
  releases: { projectDraft: 'editor', consumer: '1', everlight: '1', relay: '1' },
}
const approved = unwrap(restore(bundle, lock))
assert.equal(restore(bundle, { ...lock, releases: { ...lock.releases, relay: '2' } }).ok, false)
const def = approved.catalog.projectDraft[0]
const { projectDraft, ...catalog } = approved.catalog
const widget = unwrap(editDocument(def, { catalog, allowed: () => true }))
const change = {
  commandId: 'fresh',
  document: def.id,
  baseRevision: 0,
  scope: 'definition',
  path: ['body', 'children', 'comparison', 'inputs', 'b'],
  before: ui.input('current'),
  after: ui.input('selected'),
}
assert.equal(unwrap(widget.apply(change)).revision, 1)
assert.deepEqual(
  widget.read().source.body.children.find((x) => x.key === 'comparison').inputs.b,
  change.after,
)
console.log(
  'LC12–14 · installed model 27/200 · rear 1750, bars 1500/2380 · widget restored, lock mismatch rejected, b rebound',
)
