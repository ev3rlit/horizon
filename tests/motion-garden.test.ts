import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import {
  compileAnimationSource,
  type AnimationProvider,
  type AnimationSource,
  type BoundAnimation,
} from 'everlight-engine/animation'
import { curve } from 'everlight-engine/curves'
import { field, type VolumeField } from 'everlight-engine/field'
import { geometry, type Geometry } from 'everlight-engine/geometry'
import { modeling, type SurfaceSource } from 'everlight-engine/modeling'
import { transform, type Vec3 } from 'everlight-engine/spatial'
import { pose, type ResolvedPose } from '@everlight/pose'
import { secondary } from '@everlight/secondary'
import { deform } from '@everlight/deformation'
import { garden, reedRecipe } from '../examples/motion/reed.js'
import { declarationSource, declarationWriter } from '../packages/engine/src/authoring.ts'
import { value, problem } from './support/operation.ts'

const document: AnimationSource = JSON.parse(
  readFileSync('docs/features/character-animation/reed.source.json', 'utf8'),
)
const stem = modeling.source(
  'stem',
  [
    {
      key: 'shoot',
      origin: 'A',
      edge: 'D',
      width: 0.5,
      sections: [
        { key: 'low', length: 1, end: 'B', edge: 'E' },
        { key: 'high', length: 1, end: 'C', edge: 'F' },
      ],
    },
  ],
  6,
)
const edited = modeling.sculpt(stem, { vertex: 'B', radius: 0.25, offset: [0, 0, 0.125] }, 7)
test('Picking an exact edge keeps nonnegative barycentric weights', () => {
  const g = geometry.create({
    key: 'edge',
    positions: [
      [0, 0, 0],
      [1, 0, 0],
      [0, 1, 0],
    ],
    corners: [0, 1, 2],
  })
  assert.deepEqual(geometry.raycast([0.9, 0.1, 1], [0, 0, -1], g)?.anchor.bary, [0, 0.9, 0.1])
  assert.equal(geometry.raycast([0.9, 0.1001, 1], [0, 0, -1], g), undefined)
})
const wind = field.scalar({
  space: 'grove',
  unit: 'm/s',
  origin: [0, 0, 0],
  step: [2, 1, 1],
  size: [2, 2, 2],
  values: [0, 10, 0, 10, 0, 10, 0, 10],
})
const response = curve.keyframes(
  [
    { x: 0, y: 0 },
    { x: 10, y: 90 },
  ],
  'm/s',
  'deg',
)
function angle(volume: VolumeField, at: Vec3) {
  if (volume.space !== 'grove' || volume.unit !== response.axis || response.unit !== 'deg')
    throw Error('garden.response')
  return curve.sample(response, field.sample(volume, at))
}
function near(a: readonly number[], b: readonly number[]) {
  assert.equal(a.length, b.length)
  assert.ok(Math.hypot(...a.map((v, i) => v - b[i])) < 1e-10, JSON.stringify({ a, b }))
}
function read(bound: BoundAnimation, at: Vec3) {
  const degrees = angle(wind, at)
  const result = value(bound.evaluate({ angle: degrees }, ['stem', 'sockets', 'stem']))
  const surface = result.values.stem as Geometry
  const resolved = result.values.sockets as ResolvedPose
  const socket = transform.applyPoint(pose.at('Stem', resolved), [1, 0, 0])
  assert.equal(result.executed.length, 5)
  assert.equal(surface.stage, 'skeleton')
  return { surface, socket, degrees }
}
test('D1/D | the checked-in recipe reads a procedural ribbon and shares a wind response across placements', () => {
  assert.deepEqual({ ...document, ...reedRecipe() }, document)
  const plan = value(compileAnimationSource(document, garden))
  const g = modeling.evaluate(edited).geometry
  const west = value(plan.bind({ plant: { revision: 7, value: g } }))
  const east = value(plan.bind({ plant: { revision: 7, value: g } }))
  assert.deepEqual(value(west.evaluate({ angle: 45 }, ['sockets'])).executed, ['axis', 'bent', 'placed'])
  const still = read(west, [0, 0, 0])
  for (const x of [0, 1, 2]) {
    const { surface, socket, degrees } = read(east, [x, 0, 0])
    assert.equal(field.sample(wind, [x, 0, 0]), x * 5)
    assert.equal(degrees, 45 * x)
    const theta = (x * Math.PI) / 4
    near(socket, [Math.cos(theta), Math.sin(theta), 0])
    for (const key of surface.pointKeys) {
      const i = g.pointKeys.indexOf(key),
        [u, v, z] = g.positions[i],
        w = u / 2
      near(surface.positions[i], [
        u * (1 - w) + w * (u * Math.cos(theta) - v * Math.sin(theta)),
        v * (1 - w) + w * (v * Math.cos(theta) + u * Math.sin(theta)),
        z,
      ])
    }
    assert.deepEqual(read(west, [0, 0, 0]), still)
  }
  const { surface } = read(east, [2, 0, 0])
  near(surface.bounds.min, [-0.5, 0, 0])
  near(surface.bounds.max, [0.5, 2, 0.125])
  for (const i of [1, 6, 9]) {
    const j = surface.corners[i]
    assert.equal(surface.pointKeys[j], 'B')
    near(surface.positions[j], [0.5, 0.5, 0.125])
    assert.deepEqual(surface.uv![i], i === 1 ? [1, 0] : [0, 0])
  }
  const ref = geometry.anchor(2, [1 / 3, 1 / 3, 1 / 3], 0, g)
  const hit = geometry.raycast([0, 1.5, 1], [0, 0, -1], surface)!
  assert.deepEqual(hit.pointKeys, ['B', 'C', 'F'])
  assert.equal(hit.face, ref.face)
  near(geometry.follow(ref, surface).position, [0, 1.5, 1 / 24])
  assert.throws(() => angle({ ...wind, unit: 'm' }, [1, 0, 0]), /garden.response/)
  assert.throws(() => angle(wind, [3, 0, 0]), /field.outside/)
  assert.equal(problem(east.evaluate({ angle: 91 })).code, 'animation.sample')
  assert.deepEqual(read(east, [0, 0, 0]), still)
})

test('D1/Q | restore, grow, rebind and undo one branch without replacing the other placement', () => {
  const oldPlan = value(compileAnimationSource(document, garden))
  const oldModel = modeling.evaluate(edited)
  const fixed = value(oldPlan.bind({ plant: { revision: 7, value: oldModel.geometry } }))
  const original = read(fixed, [2, 0, 0])
  const leaf = {
    key: 'leaf',
    origin: 'E',
    edge: 'J',
    width: 0.125,
    sections: [{ key: 'tip', length: 0.5, end: 'K', edge: 'L' }],
  }
  const grown = modeling.branch(edited, leaf, 8, 2)
  const asset = { asset: 'reedModel', revision: 8, output: 'stem' }
  const provider: AnimationProvider = {
    ...garden,
    inputs: {
      ...garden.inputs,
      plant: {
        declaration: asset,
        port: { kind: 'geometry', geometry: 'reedModel/8/stem' },
        validate: (input) =>
          (input as Geometry)?.key === 'stem' &&
          (input as Geometry).revision === 8 &&
          (input as Geometry).topology === 2,
      },
    },
  }
  const next = { ...document, inputs: { ...document.inputs, plant: asset } }
  assert.equal(problem(compileAnimationSource(next, garden)).code, 'animation.input')
  for (const format of ['json', 'yaml'] as const) {
    const saved = value(declarationWriter(format)({ animation: next, model: grown }))
    const restored = value(declarationSource(saved, format).read()) as {
      animation: AnimationSource
      model: SurfaceSource
    }
    const fresh = modeling.evaluate(restored.model)
    const plan = value(compileAnimationSource(restored.animation, provider))
    assert.equal(
      problem(oldPlan.bind({ plant: { revision: 8, value: fresh.geometry } })).code,
      'animation.asset',
    )
    assert.equal(
      problem(plan.bind({ plant: { revision: 8, value: oldModel.geometry } })).code,
      'animation.asset',
    )
    const other = value(plan.bind({ plant: { revision: 8, value: fresh.geometry } }))
    const updated = read(other, [2, 0, 0])
    assert.equal(fresh.spans.length, 3)
    assert.equal(updated.surface.pointKeys.length, 9)
    assert.deepEqual(updated.socket, original.socket)
    for (const k of original.surface.pointKeys) {
      const i = original.surface.pointKeys.indexOf(k),
        j = updated.surface.pointKeys.indexOf(k)
      near(updated.surface.positions[j], original.surface.positions[i])
    }
    // Secondary motion acts only on leaf tips. The socket and immutable rest geometry stay independent.
    const particle = { position: [1, 0, 0] as Vec3, velocity: [0, 0, 0] as Vec3, inverseMass: 1 }
    const moving = secondary.springBone(particle, updated.socket, 10, 1, 1 / 60)
    const tip = updated.surface.pointKeys.indexOf('L')
    const offsets = updated.surface.pointKeys.map((_, i) => [0, 0, i === tip ? moving.position[1] : 0])
    const detail = deform.displace(
      { offsets, space: updated.surface.space, maximum: 0.01 },
      updated.surface,
    )
    assert.ok(detail.positions[tip][2] > updated.surface.positions[tip][2])
    assert.deepEqual(read(other, [2, 0, 0]), updated)
    assert.deepEqual(read(fixed, [2, 0, 0]), original)
    assert.deepEqual(modeling.evaluate(edited), oldModel)
    assert.deepEqual(modeling.evaluate(modeling.branch(edited, leaf, 8, 2)), fresh)
  }
})
