import assert from 'node:assert/strict'
import test from 'node:test'
import { box, orb, pipe, rod } from './kit.js'
import { openProject, project } from './project.js'
import { snapshot } from './export.js'
import { verifyGlb } from '../p3-glb.js'

const color = '#C36148'
function example() {
  return project('sample', [
    box('base', [2, 0.2, 1], color, [0, 0.1, 0], 0.015),
    rod('brace', [-1, 0.2, 0], [1, 1.2, 0.5], 0.05, color),
    orb('lamp', [0.12, 0.12, 0.12], color, [1, 1.2, 0.5]),
    orb('other', [0.08, 0.1, 0.08], color, [-1, 0.2, 0]),
    pipe(
      'lead',
      [
        [0, 0, 0],
        [0, 0.18, 0],
        [0.05, 0.36, 0],
      ],
      0.02,
      color,
    ),
  ])
}
test('Gallery uses versioned shared solids, preserves endpoint transforms and survives GLB round trip', async () => {
  const { model, artifact } = openProject(JSON.parse(JSON.stringify(example())))
  assert.equal(artifact.meshes.length, 4)
  assert.equal(artifact.instances.length, 5)
  assert.equal(artifact.instances[2].mesh, artifact.instances[3].mesh)
  const m = artifact.instances[1].matrix
  for (const [i, x] of [1, 1.2, 0.5].entries()) assert.ok(Math.abs(m[9 + i] + m[3 + i] - x) < 1e-10)
  const copy = snapshot(model, artifact)
  const result = await verifyGlb(copy, copy.file.bytes, copy.file.report)
  assert.equal(result.placements, 5)
  assert.deepEqual(
    copy.file.report.losses.map((l) => l.item),
    ['calls', 'history', 'selection', 'polygons', 'corners'],
  )
})
test('An expired geometry reference cannot publish a stale part', () => {
  const p = example()
  p.source.program.compose[0].options.version = 'expired'
  assert.throws(() => openProject(p), /assetVersion/)
  assert.throws(() => rod('bad', [0, 0, 0], [0, 0, 0], 1, color), RangeError)
})

test('Brush on one copy preserves the shared source and exports only the sculpted positions', async () => {
  const seed = orb('seed', [1, 1, 1], color, [0, 1, 0])
  const doc = project('brush', [
    seed,
    {
      ...seed,
      id: 'copy',
      position: [2.5, 1, 0],
      sculpt: { center: [0, 1, 0], radius: 0.8, delta: [0, 0.2, 0] },
    },
  ])
  const { model, artifact } = openProject(JSON.parse(JSON.stringify(doc)))
  assert.equal(Object.keys(doc.assets.shapes!).length, 1)
  assert.equal(artifact.meshes.length, 2)
  const heights = model.parts.map((p) => Math.max(...p.solid.vertices.map((v) => v[1])))
  assert.deepEqual(heights, [1, 1.2])
  const copy = snapshot(model, artifact)
  assert.deepEqual(
    copy.file.report.losses.filter((l) => l.item === 'sculpt').map((l) => l.path),
    [['brush', 'brush_copy']],
  )
  const facts = await verifyGlb(copy, copy.file.bytes, copy.file.report)
  assert.equal(facts.placements, 2)
})
