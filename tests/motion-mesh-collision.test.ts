import assert from 'node:assert/strict'
import test from 'node:test'
import { cloth } from '@everlight/cloth'
import { dynamics, type MeshContacts, type Particle } from '@everlight/dynamics'
import { geometry, sample, type Vectors } from 'everlight-engine/geometry'
import type { Vec3 } from 'everlight-engine/spatial'

const O: Vec3 = [0, 0, 0],
  X: Vec3 = [1, 0, 0],
  Y: Vec3 = [0, 1, 0]
function near(value: number, expected: number, tol = 1e-8) {
  assert.ok(Math.abs(value - expected) <= tol, `${value} != ${expected} (tolerance ${tol})`)
}
const particle = (position: Vec3, velocity: Vec3 = O, inverseMass = 1): Particle => ({
  position,
  velocity,
  inverseMass,
})
const loads = (particles: readonly Particle[]) => particles.map(() => dynamics.force(O))
const g = geometry.create({
  key: 'plate',
  positions: [O, X, Y],
  corners: [0, 1, 2],
  pointKeys: ['a', 'b', 'c'],
  faceKeys: ['plate'],
})
const definition = { space: g.space, thickness: 0.1, colliders: [{ key: 'wall', from: g }] }
function step(particles: Particle[], mesh: MeshContacts = definition, budget = 32, substeps = 1) {
  return dynamics.step(particles, loads(particles), [], 1, substeps, 4, { rules: [], budget, mesh })
}
test('finite clearance reaches a triangle face, boundary edge and vertex before zero crossing', () => {
  const sweep = (x: number, y: number) =>
    dynamics.sweep('vertexFace', [[x, y, 1], O, X, Y], [[x, y, -1], O, X, Y], 0.1)
  const face = sweep(0.25, 0.25)!
  near(face.time, 0.45)
  near(face.distance, 0.1)
  assert.deepEqual(face.weights, [0.5, 0.25, 0.25])
  const edge = sweep(0.5, -0.06)!
  near(edge.time, (1 - 0.08) / 2)
  near(edge.weights[0], 0.5)
  near(edge.weights[2], 0)
  near(edge.normal[1], -0.6)
  near(edge.normal[2], 0.8)
  const vertex = sweep(-0.03, -0.04)!
  near(vertex.time, (1 - Math.sqrt(0.01 - 0.0025)) / 2)
  near(vertex.weights[0], 1)
  assert.equal(sweep(-0.1, -0.1), undefined)
})
test('coplanar motion, grazing, moving parallel edges and degenerate features remain finite', () => {
  const through = (y: number) =>
    dynamics.sweep('vertexFace', [[-1, y, 0], O, X, Y], [[1, y, 0], O, X, Y], 0.1)
  near(through(0.25)!.time, 0.45)
  near(through(-0.1)!.time, 0.5, 1e-6)
  assert.equal(through(-0.10001), undefined)
  const horizontal = [O, X],
    vertical = (x: number) => [
      [x, -1, 0],
      [x, 1, 0],
    ]
  const crossing = dynamics.sweep(
    'edgeEdge',
    [...horizontal, ...vertical(2)],
    [...horizontal, ...vertical(-2)],
    0.1,
  )!
  near(crossing.time, 0.225)
  near(crossing.normal[0], -1)
  const parallel = dynamics.sweep(
    'edgeEdge',
    [O, X, [0, 1, 0], [1, 1, 0]],
    [O, X, [1, -1, 0], [0, -1, 0]],
    0.1,
  )!
  near(parallel.time, 0.45)
  const collapsed = dynamics.sweep('vertexFace', [[0.4, 1, 0], O, X, O], [[0.4, -1, 0], O, X, O], 0.1)!
  near(collapsed.time, 0.45)
  const points = dynamics.sweep('edgeEdge', [O, O, Y, Y], [O, O, [0, -1, 0], [0, -1, 0]], 0.1)!
  near(points.time, 0.45)
  const coincident = dynamics.sweep('edgeEdge', [O, O, O, O], [O, O, O, O], 0.1)!
  near(coincident.time, 0)
  near(Math.hypot(...coincident.normal), 1)
  assert.throws(() => dynamics.sweep('edgeEdge', [O, O, O, O], [O, O, O, O], 0), /sweep/)
  assert.throws(
    () => dynamics.sweep('edgeEdge', [O, O, O, O], [O, O, O, [NaN, 0, 0]], 0.1),
    /geometry.vector/,
  )
})
test('a sub-frame interval much smaller than a uniform sample spacing cannot tunnel', () => {
  const start = 12345,
    travel = 1000000,
    r = 0.0001
  const hit = dynamics.sweep(
    'vertexFace',
    [[0.25, 0.25, start], O, X, Y],
    [[0.25, 0.25, start - travel], O, X, Y],
    r,
  )!
  near(hit.time, (start - r) / travel, 1e-12)
  near(hit.distance, r, 2e-8)
  const recovered = step([particle([0.25, 0.25, start], [0, 0, -travel])], {
    ...definition,
    thickness: r,
  })
  near(recovered.points[0].position[2], r, 1e-9)
  near(recovered.points[0].velocity[2], 0)
})
test('mesh sweep preserves the notch of a nonconvex L and sees the near face first', () => {
  const L = geometry.create({
    key: 'ledge',
    positions: [O, [2, 0, 0], [2, 1, 0], [1, 1, 0], [1, 2, 0], [0, 2, 0]],
    corners: [0, 1, 3, 1, 2, 3, 0, 3, 5, 3, 4, 5],
  })
  const out = step([particle([1.5, 1.5, 1], [0, 0, -2]), particle([0.2, 1.6, 1], [0, 0, -2])], {
    ...definition,
    colliders: [{ key: 'ledge', from: L }],
  })
  near(out.points[0].position[2], -1)
  near(out.points[1].position[2], 0.1)
  assert.equal(out.meshHits.length, 1)
  assert.equal(out.meshHits[0].collider, 'ledge')
  near(out.meshHits[0].time, 0.45)
  const upper = sample(
    g,
    g.positions.map(([x, y]) => [x, y, 0.5]),
  )
  const low = { key: 'a', from: g },
    high = { key: 'z', from: upper }
  const run = (colliders: MeshContacts['colliders']) =>
    step([particle([0.25, 0.25, 1], [0, 0, -2])], { ...definition, colliders })
  const result = run([low, high])
  assert.deepEqual(result, run([high, low]))
  near(result.points[0].position[2], 0.6)
  assert.equal(result.meshHits[0].collider, 'z')
  near(result.meshHits[0].time, 0.2)
})
test('kinematic mesh interpolation, relative restitution and equal opposite reaction over substeps', () => {
  const to = sample(
    g,
    g.positions.map(([x, y]) => [x, y, 1]),
  )
  const c = { key: 'lift', from: g, to }
  const out = step([particle([0.25, 0.25, 0.8], O, 0.5)], { ...definition, colliders: [c] }, 1, 2)
  assert.deepEqual(out.meshCandidates, [0, 1])
  const hit = out.meshHits[0]
  assert.equal(hit.substep, 1)
  near(hit.time, 0.4)
  near(out.points[0].position[2], 1.1)
  near(out.points[0].velocity[2], 1)
  near(hit.normalImpulse, 2)
  near(hit.reaction[2], -2)
  const bouncing = step([particle([0.25, 0.25, 0.8])], {
    ...definition,
    colliders: [{ ...c, restitution: 0.5 }],
  })
  near(bouncing.points[0].velocity[2], 1.5)
  near(bouncing.meshHits[0].reaction[2], -1.5)
  assert.equal(g.positions[0][2], 0)
})
test('Coulomb limit uses velocity relative to the kinematic triangle and balances tangential momentum', () => {
  const run = (speed: number, pointSpeed = 0) => {
    const to = sample(
      g,
      g.positions.map(([x, y]) => [x + speed, y, 0]),
    )
    return step([particle([0.25, 0.25, 0.2], [pointSpeed, 0, -0.2], 0.5)], {
      ...definition,
      colliders: [{ key: 'belt', from: g, to, friction: 0.25 }],
    })
  }
  const slide = run(0.15),
    hit = slide.meshHits[0]
  near(slide.points[0].velocity[0], 0.05)
  near(Math.abs(hit.reaction[0]), 0.25 * hit.normalImpulse)
  near(hit.reaction[0] + 2 * slide.points[0].velocity[0], 0)
  near(run(0.02).points[0].velocity[0], 0.02)
  near(run(0.1, 0.1).meshHits[0].reaction[0], 0)
})
test('self candidate generation excludes one-ring neighbors and preserves mass-weighted linear momentum', () => {
  const surface = geometry.create({
    key: 'sheet',
    positions: [O, X, Y, [0.25, 0.25, 0.4]],
    corners: [0, 1, 2],
  })
  const c = cloth.thickness(0.1, cloth.define(surface, [[0, 1, 2]], 4))
  const moving = {
    ...c,
    particles: c.particles.map((p, i) =>
      particle(p.position, i === 3 ? [0, 0, -60] : O, [1, 2, 4, 0.5][i]),
    ),
  }
  const run = (budget: number) =>
    cloth.step(moving, loads(moving.particles), [], 1, 5, { budget, self: true })
  const out = run(1)
  assert.deepEqual(out.meshCandidates, [1])
  near(out.meshHits[0].time, 0.3)
  const den = 0.5 + 0.5 ** 2 + 2 * 0.25 ** 2 + 4 * 0.25 ** 2
  near(out.meshHits[0].multiplier, 0.7 / den)
  near(out.meshHits[0].normalImpulse, 60 / den)
  near(
    out.cloth.particles.reduce((s, p) => s + p.velocity[2] / p.inverseMass, 0),
    -120,
  )
  near(
    out.cloth.particles.reduce((s, p) => s + p.position[2] / p.inverseMass, 0),
    -1.2,
  )
  assert.throws(() => run(0), /motion.stepBudget/)
  assert.deepEqual(run(1), out)
  const adjacent = {
    ...moving,
    panels: [
      [0, 1, 2],
      [0, 3],
    ],
  }
  assert.deepEqual(
    cloth.step(adjacent, loads(adjacent.particles), [], 1, 2, { self: true, budget: 0 }).meshCandidates,
    [0],
  )
})
test('automatic edge pairs and external vertex against moving cloth triangle work without a pair list', () => {
  const cross = geometry.create({
    key: 'cross',
    positions: [
      [-1, 0, 1],
      [1, 0, 1],
      [0, -1, 0],
      [0, 1, 0],
    ],
  })
  const c = cloth.thickness(
    0.1,
    cloth.define(
      cross,
      [
        [0, 1],
        [2, 3],
      ],
      4,
    ),
  )
  const falling = {
    ...c,
    particles: c.particles.map((p, i) => particle(p.position, i < 2 ? [0, 0, -120] : O)),
  }
  const out = cloth.step(falling, loads(falling.particles), [], 1, 3, { self: true, budget: 1 })
  assert.equal(out.meshHits[0].feature, 'edgeEdge')
  near(out.meshHits[0].time, 0.45)
  near(out.surface.positions[0][2] - out.surface.positions[2][2], 0.1)
  const panel = cloth.thickness(0.1, cloth.define(g, [[0, 1, 2]], 3))
  const coords: Vectors = [
    [0.25, 0.25, 1],
    [0.3, 0.25, 1],
    [0.25, 0.3, 1],
  ]
  const old = geometry.create({ key: 'small', positions: coords, corners: [0, 1, 2] })
  const moved = sample(
    old,
    coords.map(([x, y]) => [x, y, -1]),
  )
  const impact = cloth.step(panel, loads(panel.particles), [], 1, 4, {
    budget: 16,
    colliders: [{ key: 'needle', from: old, to: moved }],
  })
  assert.ok(impact.meshHits.some((h) => h.collider === 'needle' && h.feature === 'vertexFace'))
  assert.ok(impact.surface.positions.every((p) => p[2] < 0))
})
test('invalid source identity, impossible collision, duplicate keys and full candidate budget reject atomically', () => {
  const original = [particle([0.25, 0.25, 1], [0, 0, -2])]
  const snapshot = structuredClone(original)
  const bad = (mesh: MeshContacts) => step(original, mesh)
  assert.throws(() => step(original, definition, 0), /motion.stepBudget/)
  assert.throws(
    () => bad({ ...definition, colliders: [...definition.colliders, ...definition.colliders] }),
    /collider/,
  )
  assert.throws(() => bad({ ...definition, space: 'other' }), /collider/)
  assert.throws(
    () => bad({ ...definition, colliders: [{ key: 'wall', from: g, to: { ...g, revision: 2 } }] }),
    /animation.geometry/,
  )
  assert.throws(() => bad({ ...definition, friction: -1 }), /material/)
  assert.throws(() => step([particle([0.25, 0.25, 0.05], O, 0)]), /infeasible/)
  assert.deepEqual(original, snapshot)
})
test('mesh and analytic rules share a candidate budget and malformed endpoint coordinates fail before solving', () => {
  const particles = [particle([0.25, 0.25, 1], [0, 0, -2])]
  const run = (budget: number) =>
    dynamics.step(particles, loads(particles), [], 1, 1, 3, {
      rules: [{ kind: 'plane', key: 'ground', i: 0, normal: [0, 0, 1], offset: -2 }],
      budget,
      mesh: definition,
    })
  assert.throws(() => run(1), /motion.stepBudget/)
  near(run(2).points[0].position[2], 0.1)
  const to = { ...g, positions: [O, X, [0, 1, NaN]] }
  assert.throws(
    () => step(particles, { ...definition, colliders: [{ key: 'bad', from: g, to }] }),
    /geometry.vector/,
  )
})
