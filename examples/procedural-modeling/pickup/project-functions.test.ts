import assert from 'node:assert/strict'
import test from 'node:test'
import { loadPickup, projectTruck } from './declarative'
import { ProjectEdits } from './project-edits'
import { center, lens, shots } from './studio'
import { read } from './parameters'
import { pickTriangle } from '../rally/picking'

test('a named prototype signature survives key order changes and rejects malformed replacements', async (t) => {
  const edit = new ProjectEdits(
    projectTruck(await loadPickup()),
    () => {},
    (msg) => assert.fail(msg),
  )
  t.after(() => edit.model.dispose())
  const name = 'common.json'
  const mod = JSON.parse(edit.state.source.files.find((f) => f.path === name)!.text)
  const fn = mod.functions.mix
  const before = edit.state.model.artifact.meshes.map((m) => m.positions)
  fn.inputs = Object.fromEntries(Object.entries(fn.inputs).reverse())
  await edit.changeModule(name, JSON.stringify(mod), 0)
  const after = edit.state.model.artifact.meshes
  assert.equal(after.length, before.length)
  after.forEach((m, i) => assert.deepEqual(m.positions, before[i]))
  const stable = edit.serialize()
  const { parameters, compose } = fn.result
  for (const result of [
    { compose },
    { compose, parameters: parameters.map(() => parameters[0]) },
    { parameters, compose: ['+', 1] },
    { parameters, compose: ['make', 'spin'] },
    { compose, parameters, operation: {} },
  ]) {
    fn.result = result
    await assert.rejects(edit.changeModule(name, JSON.stringify(mod), 1), /model.project.type/)
    assert.equal(edit.state.revision, 1)
    assert.equal(edit.serialize(), stable)
  }
})

test('the displayed tailgate and right rear tyre lead to actual source on both host viewports', async (t) => {
  const { document: doc } = projectTruck(await loadPickup())
  t.after(doc.dispose)
  const frame = read(
    await doc.present({
      view: 'pickup',
      device: 1,
      displayRevision: 1,
      submit: async (m) => ({ value: m.artifact, confirmed: Promise.resolve(1), release() {} }),
    }),
  )
  for (const aspect of [1.40292, 1.140625]) {
    for (const [view, x, y, expected, file] of [
      ['tail', 0.5, 0.456, /^gate_/, 'tail.json'],
      ['side', 0.3098, 0.5 + 0.1164 * aspect, /^wheel_rubberRearR$/, 'tyre.json'],
    ] as const) {
      const cam = lens(shots[view].eye, center, aspect)
      const hit = pickTriangle(doc.read().model.artifact, cam, aspect, x, y)!
      assert.match(hit.instance, expected)
      const selected = read(
        doc.pick(frame, { instance: hit.instance, triangle: hit.triangle, revision: 1 }),
      )
      assert.equal(selected.location.output?.file, file)
      assert.ok(selected.location.definition)
    }
  }
})
