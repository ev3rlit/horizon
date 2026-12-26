import assert from 'node:assert/strict'
import test from 'node:test'
import { fox } from './fox.js'
import { openProject, project } from './project.js'
import { snapshot } from './export.js'
import { verifyGlb } from '../p3-glb.js'

test('Fox tail sculpts two coincident rings and leaves the root and the seated body in place', async () => {
  const original = project('fox', fox(0))
  const base = openProject(JSON.parse(JSON.stringify(original))).model
  for (const curl of [0, 0.055, 0.1, 0.15, 0.2, 0.25, 0.3, 0.35, 0.38]) {
    const authored = project('fox', fox(curl))
    assert.deepEqual(authored.assets, original.assets)
    const { model, artifact } = openProject(JSON.parse(JSON.stringify(authored)))
    const [tail, tip] = ['tail', 'tailTip'].map((id) => model.parts.find((p) => p.id === id)!)
    assert.deepEqual(tail.matrix, tip.matrix)
    const seam = (p: typeof tail) => p.solid.vertices.filter((v) => Math.abs(v[1] - 0.42) < 1e-6)
    assert.equal(seam(tail).length, 21)
    // The centre of the cap comes last at one end and first at the other.
    assert.equal(seam(tip).length, 21)
    assert.deepEqual(new Set(seam(tail)), new Set(seam(tip)))
    const root = tail.solid.vertices.filter((v) => v[1] < 0.08)
    assert.ok(root.length > 1)
    assert.deepEqual(
      root,
      tail.deformation!.sculpt!.original.vertices.filter((v) => v[1] < 0.08),
    )
    assert.ok(Math.abs(tip.solid.vertices.at(-1)![0] + curl) < 1e-6)
    assert.deepEqual(
      model.parts.map((p) => p.matrix),
      base.parts.map((p) => p.matrix),
    )
    assert.deepEqual(
      model.parts.find((p) => p.id === 'body')!.solid.vertices,
      base.parts.find((p) => p.id === 'body')!.solid.vertices,
    )
    if (curl === 0.35) {
      const out = snapshot(model, artifact)
      assert.deepEqual(
        out.file.report.losses.filter((l) => l.item === 'sculpt').map((l) => l.path),
        [
          ['fox', 'brush_tail'],
          ['fox', 'brush_tailTip'],
        ],
      )
      assert.equal((await verifyGlb(out, out.file.bytes, out.file.report)).losses, 7)
    }
  }
  for (const bad of [-0.01, 0.39, NaN, Infinity]) assert.throws(() => fox(bad))
})
