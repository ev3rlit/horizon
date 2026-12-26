import assert from 'node:assert/strict'
import test from 'node:test'
import { generateAsset, initial } from '../examples/procedural-modeling/p3-assets.js'
import { compareModelEvaluations, pickModelFace } from '../packages/engine/src/modeling/index.js'
import { problem, value } from './support/operation.js'

test('P3-B: 1024 placements share the panel. One change splits one prototype and keeps stable placement keys', () => {
  const original = value(generateAsset('B04', initial, 0))
  assert.equal(original.artifact.instances.length, 1024)
  assert.equal(original.artifact.meshes.length, 1)
  const change = { ...initial, lift: 0.3, offsetX: 0.25, color: '#C47534' }
  const revised = value(generateAsset('B04', change, 3))
  assert.equal(revised.artifact.meshes.length, 2)
  assert.deepEqual(revised.target, { color: '#C47534', position: [180.25, 0, 120], capY: 2.3 })
  const target = 15 * 32 + 15
  for (const [i, part] of revised.report.parts.entries()) {
    assert.equal(part.id, original.report.parts[i].id)
    if (i !== target) assert.deepEqual(part, original.report.parts[i])
  }
  assert.deepEqual(revised.artifact.instances[target + 1].matrix.slice(9), [192, 0, 120])
  const narrowed = value(generateAsset('B04', { ...change, width: 8 }, 4))
  for (const mesh of narrowed.artifact.meshes)
    assert.equal(Math.max(...mesh.positions.filter((_, i) => i % 3 === 0)), 4)
  assert.deepEqual(narrowed.report.parts, revised.report.parts)
  const repeated = value(generateAsset('B04', change, 3))
  assert.notEqual(revised.artifact.meshes[0], repeated.artifact.meshes[0])
  assert.equal(value(compareModelEvaluations(revised.report, repeated.report)).status, 'match')
})

test('P3-E: hull placement, reserved circles, four attachments and cockpit dependencies use independent paths', () => {
  const { report, artifact } = value(generateAsset('B05', initial, 0))
  assert.equal(report.parts.length, 5)
  const by = (key: string) => report.facts.find((row) => row.path[0] === key)!.value
  assert.deepEqual(by('gap'), [0.25])
  assert.deepEqual(by('distance'), [0, 0, 0, 0])
  assert.deepEqual(by('angle'), [0, 0, 0, 0])
  assert.deepEqual(by('detail-zone'), [
    { x: 0, z: 6, blockedBy: null },
    { x: 6, z: -5, blockedBy: 'ship/engine' },
    { x: 10.25, z: -5, blockedBy: 'ship/cockpit' },
  ])
  const hit = { revision: 0, instance: artifact.instances[1].id, triangle: 0 }
  assert.equal(value(pickModelFace(artifact, hit)).part, 'ship/armor/port')
  assert.equal(problem(pickModelFace(artifact, { ...hit, level: 1 })).code, 'model.selectionLevel')
  const bad = (options: Parameters<typeof generateAsset>[3]) =>
    problem(generateAsset('B05', { ...initial, offsetX: 0.25 }, 2, options))
  assert.equal(bad({ missingCockpit: true, noDetail: true }).code, 'model.missingPart')
  assert.equal(bad({ cockpitX: 10.125 }).code, 'model.clearance')
  assert.equal(bad({ cockpitX: 9.75 }).code, 'model.interference')
  assert.equal(bad({ fixedMount: true }).code, 'model.anchorPosition')
  assert.deepEqual(bad({ noMain: true }).path, ['ship', 'hull', 'placement'])
  assert.deepEqual(bad({ noDetail: true }).path, ['ship', 'hull', 'detail-zone'])
})
