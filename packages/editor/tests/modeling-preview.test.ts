import assert from 'node:assert/strict'
import test from 'node:test'
import { armorSource } from '../../../examples/procedural-modeling/armor'
import {
  inspectModelArguments,
  materializeModel,
  openModelDocument,
  pickModelFace,
  proposeModelEdit,
  solidVolume,
  type ModelArtifact,
} from '../../engine/src/modeling/index'
import { value, problem } from '../../../tests/support/operation'
import { projectModelPreview } from '../src/host/model-preview'

test('P3-D one pixel resolves a placed face, its shared editable source and a fresh display revision', async (t) => {
  const scope = { id: 'declaration/armor', generation: 3 }
  const doc = value(openModelDocument(armorSource(), { scope }))
  t.after(() => doc.dispose())
  const paint = () =>
    doc.present({
      view: 'inspector',
      device: 0,
      async submit(model) {
        return {
          value: value(materializeModel(model.parts, model.plan.revision)),
          confirmed: Promise.resolve(model.plan.revision + 2),
          release() {},
        }
      },
    })
  const first = value(await paint())
  const preview = value(doc.retain())
  const screen = projectModelPreview(preview.value.artifact, -0.44, 0.6, 560, 380)
  const pixel = [392, 167] as const
  const hit = screen.hit(...pixel)!
  const { part, face } = value(doc.pick(first, hit))
  assert.equal(part, 'starboard')
  assert.deepEqual(face, ['plate', 'face', '+Y'])
  assert.equal(screen.hit(0, 0), undefined)
  const offset = (pixel[1] * 560 + pixel[0]) * 4
  const baseColor = screen.color().slice(offset, offset + 4)
  const selectedColor = screen.color(part, JSON.stringify(face)).slice(offset, offset + 4)
  assert.equal(selectedColor[3], 255)
  assert.notDeepEqual(baseColor, selectedColor)
  const model = doc.read().model
  const field = inspectModelArguments(model, part).find(
    (arg) => arg.call === 'plate' && arg.field === 'width',
  )!
  assert.deepEqual(field.path, ['program', 'compose', 0, 'options', 'width'])
  assert.deepEqual(field.affects, ['port', 'starboard'])
  const edit = proposeModelEdit(model.plan, scope, field, 8)
  const changed = value(value(doc.stage(edit)).complete()).model
  assert.equal(solidVolume(changed.parts[1].solid), 192)
  const second = value(await paint())
  assert.equal(problem(doc.pick(first, hit)).code, 'model.staleDisplay')
  const current = value(doc.retain())
  const edited = projectModelPreview(current.value.artifact, -0.44, 0.6, 560, 380)
  assert.deepEqual(value(doc.pick(second, edited.hit(...pixel)!)).face, face)
  assert.notDeepEqual(edited.color(), screen.color())
  assert.equal(solidVolume(value(doc.undo(1)).model.parts[1].solid), 240)
  preview.release()
  current.release()
})

test('P3-D preview depth selects the front instance even when the hidden surface is drawn last', (t) => {
  const doc = value(openModelDocument(armorSource('query'), { scope: { id: 'two', generation: 2 } }))
  t.after(() => doc.dispose())
  const artifact = value(materializeModel(doc.read().model.parts, 0))
  for (const frontFirst of [false, true]) {
    const layers: ModelArtifact = {
      ...artifact,
      instances: artifact.instances.map((item, i) => ({
        ...item,
        matrix: [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, i === Number(!frontFirst) ? 10 : 0],
      })),
    }
    const map = projectModelPreview(layers, 0, 0, 200, 200)
    const selected = value(pickModelFace(layers, map.hit(100, 100)!))
    assert.equal(selected.part, frontFirst ? 'port' : 'starboard')
    assert.deepEqual(selected.face, ['plate', 'face', '+Z'])
  }
})
