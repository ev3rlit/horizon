import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { stringify } from 'yaml'
import { defineWorld } from '../../../src/engine/world'
import { compileGame } from '../../../src/engine/composition/simulation'
import { declarationSource } from '../../../src/engine/authoring'
import { defineWorkspace } from '../src/model/workspace'
import { Editor } from '../src/model/editor'
import { catalog } from '../src/model/registry'
import { signalPreview, bindSignals } from '../src/model/signals'
import source from '../../../examples/studio/worlds/01-boreal.json' with { type: 'json' }
import reference from '../../../docs/features/spatial-editor/boreal.workspace.json' with { type: 'json' }
const setup = () => new Editor(defineWorkspace(reference), defineWorld(source), async () => {})

test('all tool presentations use a registered, CLI compatible base slot with independent identities', () => {
  const e = setup()
  for (const kind of Object.keys(catalog)) {
    const created = e.addTool(kind)
    assert.ok(created.ok, kind)
    const id = created.value
    assert.equal(e.kind(id), kind)
    assert.deepEqual(defineWorkspace(e.workspace), e.workspace)
    assert.ok(e.layout([{ kind: 'duplicate', id, as: id + '-copy' }]).ok)
    assert.equal(e.kind(id + '-copy'), kind)
    assert.ok(e.layout([{ kind: 'close', id: id + '-copy' }]).ok)
  }
  const text = JSON.stringify(e.exportLayout())
  const other = setup()
  assert.ok(other.openLayout(JSON.parse(text)).ok)
  assert.deepEqual(other.exportLayout(), e.exportLayout())
  assert.equal(other.game.revision, 0)
  const broken = JSON.parse(text)
  broken.notes.tools[0].kind = 'external-tool'
  const missing = other.openLayout(broken)
  assert.ok(!missing.ok)
  assert.equal(missing.error.code, 'package.extension')
  assert.deepEqual(other.exportLayout(), e.exportLayout())
})
test('JSON and YAML work on one detached world; source ownership and stale text are preserved', async () => {
  for (const format of ['json', 'yaml'] as const) {
    const e = setup()
    const tool = e.addTool('declaration')
    assert.ok(tool.ok)
    const id = tool.value
    const before = structuredClone(source)
    const value = { ...source, environment: { ...source.environment, haze: 0.65 } }
    e.text(id, format, format === 'json' ? JSON.stringify(value) : stringify(value))
    assert.ok((await e.commitText(id)).ok)
    assert.equal(e.game.world.environment.haze, 0.65)
    assert.equal(e.sources.size, 0)
    e.text(id, format, '{"invalid"')
    assert.ok(!(await e.commitText(id)).ok)
    assert.ok(!e.layout([{ kind: 'close', id }]).ok)
    assert.equal(e.game.world.environment.haze, 0.65)
    e.text(id, format, format === 'json' ? JSON.stringify(source) : stringify(source))
    e.input('pinned', 'height', '560')
    await e.commit('pinned')
    const conflict = await e.commitText(id)
    assert.ok(!conflict.ok)
    assert.equal(conflict.error.code, 'revision.conflict')
    assert.ok(e.sources.has(id))
    assert.deepEqual(source, before)
  }
})
test('component fields and material colors validate before a single history step', async () => {
  const e = setup()
  const base = { kind: 'parameter' as const, revision: 0, document: 'world' }
  const color = { ...base, path: 'architecture.trim' as const, value: '#414dbc', unit: 'sRGB' }
  const terrain = { ...base, path: 'terrain.snowLine' as const, value: 990, unit: 'm' }
  for (const wrong of [
    { ...color, unit: 'm' },
    { ...color, value: 'red' },
    { ...terrain, unit: '°' },
  ]) {
    assert.ok(!(await e.edit([terrain, wrong])).ok)
    assert.equal(e.game.revision, 0)
  }
  assert.ok((await e.edit([color, terrain])).ok)
  assert.equal(e.game.world.architecture.trim, '#414dbc')
  assert.equal(e.game.world.terrain.snowLine, 990)
  assert.ok((await e.travelGame('undo')).ok)
  assert.deepEqual(e.game.world, defineWorld(source))
})

test('engine signal validation pinpoints the original YAML unit and a successful link changes actual game output', async () => {
  const e = setup()
  const text = readFileSync(new URL('../../cli/examples/gravity.signals.yaml', import.meta.url), 'utf8')
  const raw = text.replace(/^ *- \{ kind: remap.*$/m, '')
  const mismatch = signalPreview(raw)
  assert.ok(!mismatch.ok)
  assert.equal(mismatch.error.code, 'unit.mismatch')
  const [where] = declarationSource(raw, 'yaml').diagnose(mismatch.error)
  assert.deepEqual(where.path, ['bindings', 0, 'target', 'range', 'unit'])
  assert.equal(raw.slice(where.start.offset, where.end.offset), 'm/s2')
  assert.equal(e.game.revision, 0)
  const linked = signalPreview(text)
  assert.ok(linked.ok)
  assert.equal(linked.value.links[0].source, 'Audio.level')
  const change = bindSignals(e.game, text)
  assert.ok(change.ok)
  assert.ok((await e.edit([change.value])).ok)
  const run = compileGame(e.game.world.simulation!.game).create()
  run.advanceTo(1)
  assert.equal(run.read({ kind: 'ref', entity: 'Body', component: 'gravity' }), 11)
  assert.ok(!bindSignals(e.game, text).ok)
  assert.ok((await e.travelGame('undo')).ok)
  assert.deepEqual(e.game.world, defineWorld(source))
})

test('grouped parameter drafts keep the first revision until accepted or explicitly discarded', async () => {
  const e = setup()
  const tool = e.addTool('terrain')
  assert.ok(tool.ok)
  const id = tool.value
  e.setParameter(id, 'terrain.snowLine', '990')
  e.input('pinned', 'height', '510')
  await e.commit('pinned')
  e.setParameter(id, 'environment.elevation', '18')
  const result = await e.commitParameters(id)
  assert.ok(!result.ok)
  assert.equal(result.error.code, 'revision.conflict')
  assert.equal(e.game.world.terrain.snowLine, 825)
  assert.equal(e.pendingCount, 1)
  assert.ok(!e.layout([{ kind: 'close', id }]).ok)
  e.discard(id)
  e.setParameter(id, 'terrain.snowLine', '990')
  e.setParameter(id, 'environment.elevation', '18')
  assert.ok((await e.commitParameters(id)).ok)
  assert.equal(e.game.world.terrain.snowLine, 990)
  assert.equal(e.game.world.environment.elevation, 18)
  assert.equal(e.pendingCount, 0)
  await e.travelGame('undo')
  assert.equal(e.game.world.terrain.snowLine, 825)
  assert.equal(e.game.world.environment.elevation, 10)
})
