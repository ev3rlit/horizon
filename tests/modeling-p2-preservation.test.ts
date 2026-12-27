import assert from 'node:assert/strict'
import test from 'node:test'
import { styledCrate, corridor } from '../examples/procedural-modeling/corridor.js'
import { engineShapes, engineSource } from '../examples/procedural-modeling/engine.js'
import { compareGameplay, protectCasing } from '../examples/procedural-modeling/p2-preservation.js'
import { combineAssembly, materializeModel, solidVolume } from '../packages/engine/src/modeling/index.js'
import { value } from './support/operation.js'

test('P2-D: retain the detailed casing after simplification closes its aperture', () => {
  const crate = styledCrate()
  const guard = protectCasing(crate)
  assert.equal(guard.proposedTriangles, 26)
  assert.equal(guard.accepted, false)
  assert.equal(guard.reason, 'bore')
  assert.equal(guard.mesh.indices.length / 3, 64)
  assert.equal(guard.mesh.levels, undefined)
  assert.equal(guard.samples.length, 13)
  assert.deepEqual(guard.samples[0], { x: 0, z: 0, contacts: [], full: [], reduced: [-6, -2] })
  for (const [i, volume] of [262.36266666667, 240, 844.8].entries())
    assert.ok(Math.abs(solidVolume(crate.parts[i].solid) - volume) <= 1e-4)
  assert.ok(Math.abs(guard.volume - 844.8) <= 1e-4)
  for (const { x, z, contacts, full } of guard.samples) {
    const expected = Math.abs(x) < 0.6 && Math.abs(z) < 2 ? [] : [-6, -2]
    assert.deepEqual(contacts, expected)
    assert.deepEqual(full, expected)
  }
  // Same volume and count but the right side fills part of the bore.
  const collision = structuredClone(crate.collision)
  const shifted = collision.parts.find((p) => p.id === 'casing/right')!
  Object.assign(shifted.matrix, { 9: 6.25 })
  assert.throws(() => protectCasing({ ...crate, collision }), /protected bore/)
})

test('P2-D: B02 cannot drop an attachment or a clearance while keeping identical draws', () => {
  const source = engineSource({ tallBolt: 'bolt3' })
  const shapes = engineShapes()
  const start = value(combineAssembly(source, shapes))
  assert.equal(start.attachments.length, 11)
  assert.equal(start.clearances.length, 36)
  assert.ok(compareGameplay(start, value(combineAssembly(source, shapes))).ok)
  const without = value(combineAssembly({ ...source, attachments: [] }, shapes))
  assert.deepEqual(value(materializeModel(start.parts, 1)), value(materializeModel(without.parts, 1)))
  const result = compareGameplay(start, without)
  assert.equal(result.ok, false)
  assert.deepEqual(
    result.missing.map(({ from, to }) => [from, to]),
    [['engine/support#top', 'engine/motor/body#base']],
  )
  const less = { ...start, clearances: start.clearances.slice(1) }
  assert.equal(compareGameplay(start, less).ok, false)
  assert.equal(compareGameplay(start, less).changed.length, 1)
})

test('P2-D: both levels retain eight B03 colliders and seven opposing anchors through rotation', () => {
  for (const seed of [42, 43])
    for (const pose of [0, 1] as const) {
      const high = corridor({ seed, pose, budget: 'high' }),
        low = corridor({ seed, pose, budget: 'low' })
      assert.ok(compareGameplay(high.collision, low.collision).ok)
      for (const scene of [high, low]) {
        const { parts, attachments } = scene.collision
        assert.equal(parts.length, 8)
        assert.equal(attachments.length, 7)
        for (const [i, body] of parts.entries()) {
          const visible = scene.artifact.instances.find((p) => p.part === 'm' + i)!
          assert.equal(body.id, 'corridor/m' + i)
          assert.equal(solidVolume(body.solid), 240)
          assert.ok(body.matrix.every((v, k) => Math.abs(visible.matrix[k] - v) <= 1e-5))
          assert.deepEqual(body.anchors.left.position, [i * 10, pose * 0.5, 3])
          assert.deepEqual(body.anchors.right.position, [i * 10 + 10, pose * 0.5, 3])
          if (!i) continue
          const previous = parts[i - 1].anchors.right
          const next = body.anchors.left
          assert.ok(Math.hypot(...previous.position.map((v, k) => v - next.position[k])) <= 1e-5)
          assert.ok(Math.abs(previous.axis.reduce((v, x, k) => v + x * next.axis[k], 0) + 1) <= 1e-6)
          const joint = attachments[i - 1]
          assert.equal(joint.from, 'corridor/m' + (i - 1) + '#right')
          assert.equal(joint.to, body.id + '#left')
          assert.ok(joint.distance <= 1e-5 && joint.angle <= 1e-6)
        }
      }
      const shifted = structuredClone(low.collision)
      Object.assign(shifted.parts[0].anchors.right.position, { 0: 10.1 })
      assert.deepEqual(compareGameplay(high.collision, shifted).changed, ['corridor/m0#right'])
    }
})
