import { test } from 'node:test'
import assert from 'node:assert/strict'
import { loadPickup, projectTruck } from './declarative'
import { ProjectEdits } from './project-edits'
import { importLegacyPickup } from './migration'
import { source } from './source'
import { defaults, keys, presets, read } from './parameters'
import { readModelProjectSync } from '../../../packages/engine/src/modeling/project-source'
import { center, lens, shots } from './studio'
import { pickTriangle } from '../rally/picking'
import type { Request } from './edits'

test('TALUS host coalesces the drag into one accepted edit, restores on error and reopens the delivered file', async (t) => {
  const plan = await loadPickup()
  const calls: Request[] = [],
    errors: string[] = []
  const edit = new ProjectEdits(
    projectTruck(plan),
    (r) => calls.push(r),
    (e) => errors.push(e),
  )
  t.after(() => edit.model.dispose())
  assert.deepEqual(edit.order, keys)
  assert.deepEqual(
    edit.presets.map((p) => p.values),
    presets.map((p) => p.values),
  )
  for (const n of [1740, 2000, 2080]) edit.input('bedLength', n)
  assert.equal(edit.can('undo'), false)
  assert.deepEqual(edit.state.values, defaults)
  edit.model.evaluate(edit.current, true)
  assert.equal(edit.state.preview?.values.bedLength, 2080)
  assert.equal(edit.finish(), true)
  assert.equal(edit.finish(), false)
  assert.equal(edit.state.revision, 1)
  assert.equal(edit.state.preview, undefined)
  assert.equal(calls.filter((r) => !r.preview).length, 1)
  edit.travel('undo')
  assert.equal(edit.can('undo'), false)
  assert.deepEqual(edit.current, defaults)
  edit.travel('redo')
  edit.input('bedLength', 1500)
  edit.cancel()
  assert.equal(edit.current.bedLength, 2080)
  assert.equal(edit.number('bedLength', 1581), false)
  assert.equal(errors.length, 1)
  assert.equal(edit.current.bedLength, 2080)
  const packed = edit.serialize()
  const saved = read(readModelProjectSync({ packageText: packed }))
  assert.equal(saved.root.values.bedLength, 2080)
  assert.equal(saved.files.length, plan.source.files.length)
  edit.replace(projectTruck(await loadPickup(packed)))
  assert.equal(edit.can('undo'), false)
  assert.equal(edit.current.bedLength, 2080)
  const doc = edit.model.document
  const frame = read(
    await doc.present({
      view: 'pickup',
      device: 1,
      displayRevision: 46,
      submit: async (model) => ({ value: model.artifact, confirmed: Promise.resolve(4), release() {} }),
    }),
  )
  const cam = lens(shots.tail.eye, center, 16 / 9)
  const hit = pickTriangle(edit.state.model.artifact, cam, 16 / 9, 0.5, 0.456)!
  assert.ok(hit)
  const selected = read(
    doc.pick(frame, { revision: 46, instance: hit.instance, triangle: hit.triangle }),
  )
  assert.equal(edit.state.model.parts.get(selected.part)?.id, 'gate')
})
test('module editing changes the production recipe and lock together, including undo and a fresh open', async (t) => {
  const plan = await loadPickup()
  const edit = new ProjectEdits(
    projectTruck(plan),
    () => {},
    (msg) => assert.fail(msg),
  )
  t.after(() => edit.model.dispose())
  const path = 'tyre.json'
  const old = plan.source.files.find((f) => f.path === path)!.text
  const next = old.replace(/"stationCount":\s*56/, '"stationCount":48')
  assert.notEqual(old, next)
  const initial = edit.state.model.artifact.meshes.find((m) => m.id === 'wheel_tread')!
  await assert.rejects(edit.changeModule(path, '{', 0))
  assert.equal(edit.state.revision, 0)
  assert.equal(edit.state.source.digest, plan.source.digest)
  await edit.changeModule(path, next, 0)
  assert.equal(edit.state.revision, 1)
  const packed = edit.serialize()
  const reopened = projectTruck(await loadPickup(packed))
  t.after(reopened.dispose)
  const tread = reopened.document.read().model.artifact.meshes.find((m) => m.id === 'wheel_tread')!
  assert.equal(initial.indices.length - tread.indices.length, (56 - 48) * 7 * 12 * 3)
  await assert.rejects(edit.changeModule(path, old, 0))
  edit.travel('undo')
  assert.equal(edit.state.source.digest, plan.source.digest)
  edit.travel('redo')
  assert.equal(edit.serialize(), packed)
})
test('all shipped legacy presets migrate to independent project sources', async () => {
  const plan = await loadPickup()
  for (const row of presets) {
    const migrated = read(
      importLegacyPickup(JSON.stringify(source(row.values)), plan.source, '6493ad43'),
    )
    assert.deepEqual(migrated.source.root.values, row.values)
    assert.equal(migrated.report.templateDigest, plan.source.digest)
  }
})
