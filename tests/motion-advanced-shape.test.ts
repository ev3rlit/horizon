import test from 'node:test'
import assert from 'node:assert/strict'
import { geometry, type Cell, type Remesh } from 'everlight-engine/geometry'
import type { Vec3 } from 'everlight-engine/spatial'
import { cloth, softBody } from '@everlight/cloth'
import { dynamics, type Particle } from '@everlight/dynamics'
import { muscle, tissue } from '@everlight/tissue'
import { strand } from '@everlight/strands'
import { morph } from '@everlight/deformation'
import { skin } from '@everlight/skinning'
import { field } from 'everlight-engine/field'
import { weight } from 'everlight-engine/weights'

const near = (x: number, y: number, eps = 1e-9) =>
  assert.ok(Math.abs(x - y) < eps, JSON.stringify({ x, y }))
const O: Vec3 = [0, 0, 0],
  X: Vec3 = [1, 0, 0],
  Y: Vec3 = [0, 1, 0],
  Z: Vec3 = [0, 0, 1]
const sheet = geometry.create({
  key: 'square',
  positions: [O, X, Y, [0, -1, 0]],
  pointKeys: ['A', 'B', 'C', 'D'],
  corners: [0, 1, 2, 1, 0, 3],
  faceKeys: ['top', 'bottom'],
  normals: Array(6).fill(Z),
  tangents: Array(6).fill([1, 0, 0, 1]),
  uv: [
    [0, 0],
    [1, 0],
    [0, 1],
    [1, 0.5],
    [0, 0.5],
    [0, 1],
  ],
})
const clothState = cloth.define(
  sheet,
  [
    [0, 1, 2],
    [1, 0, 3],
  ],
  4,
)
const rest = [O, X, Y, Z],
  loads = rest.map(() => dynamics.force(O))
const cells: Cell[] = [[0, 1, 2, 3]]
const pos = (position: Vec3, inverseMass = 1): Particle => ({ position, velocity: O, inverseMass })
test('N | signed hinge distinguishes opposite folds with identical endpoint distance', () => {
  const target = geometry.create({ ...sheet, positions: [O, X, Y, [0, -0.8, 0.6]] })
  const rule = cloth.bend([[0, 1]], 0, target)
  const folded = cloth.pin(
    [
      { index: 0, position: O },
      { index: 1, position: X },
      { index: 2, position: Y },
    ],
    { ...clothState, particles: [pos(O), pos(X), pos(Y), pos([0, -0.8, -0.6])] },
  )
  const before = cloth.bend(
    [[0, 1]],
    0,
    geometry.create({ ...sheet, positions: folded.particles.map((p) => p.position) }),
  )
  near(before[0].angle, -rule[0].angle)
  const solved = cloth.step(folded, loads, rule, 1, 8)
  const after = cloth.bend([[0, 1]], 0, solved.surface)
  near(after[0].angle, rule[0].angle, 1e-7)
  assert.deepEqual(solved.surface.positions.slice(0, 3), [O, X, Y])
  assert.throws(
    () => cloth.step(cloth.pin([{ index: 3, position: [0, -0.8, -0.6] }], folded), loads, rule),
    /cloth.infeasible/,
  )
  assert.deepEqual(folded.particles[3].position, [0, -0.8, -0.6])
})
test('N | unilateral tether preserves slack and separates non-neighboring contacts', () => {
  const base = cloth.pin([{ index: 0, position: O }], clothState)
  near(cloth.step(base, loads, [cloth.tether(1, 0, 0.5)]).surface.positions[1][0], 0.5)
  near(cloth.step(base, loads, [cloth.tether(1, 0, 2)]).surface.positions[1][0], 1)
  const folded = cloth.thickness(0.25, {
    ...base,
    particles: [...base.particles.slice(0, 3), pos([0, 0.95, 0])],
  })
  const rules = cloth.selfCollision(
    [
      [2, 3],
      [3, 2],
      [1, 2],
    ],
    1,
    folded,
  )
  assert.equal(rules.length, 1)
  const out = cloth.step(folded, loads, rules)
  near(out.surface.positions[2][1] - out.surface.positions[3][1], 0.25)
  assert.ok(out.lambda[0] > 0)
  assert.throws(() => cloth.step(base, loads, [cloth.tether(1, 2, 1)]), /cloth.tether/)
  const coincident = cloth.thickness(0.25, {
    ...base,
    particles: [...base.particles.slice(0, 3), pos(Y)],
  })
  const overlap = cloth.step(coincident, loads, cloth.selfCollision([[2, 3]], 1, coincident))
  near(overlap.surface.positions[2][1] - overlap.surface.positions[3][1], 0.25)
})
test('K | elastic edge and volume projection reduces signed tetrahedron residual without moving pins', () => {
  const body = softBody.elasticity('linear', 50000, softBody.define(cells, rest, 4))
  const particles = [pos(O, 0), pos(X, 0), pos(Y, 0), pos([0, 0, 1.25])]
  const result = softBody.advance(body, particles, loads, { bulk: 100000, iterations: 8 })
  assert.ok(Math.abs(result.residuals[0]) < 0.25 / 6)
  assert.deepEqual(
    result.points.slice(0, 3).map((p) => p.position),
    [O, X, Y],
  )
  assert.throws(
    () => softBody.advance(body, [...particles.slice(0, 3), pos([0, 0, -1])], loads, { bulk: 100 }),
    /invertedCell/,
  )
})
test('K | neo-Hookean forces match energy differences and conserve force under shear', () => {
  const body = tissue.define(cells, rest, { density: 6, bulk: 30, modulus: 10 })
  const p = [O, X, Y, [0.2, 0.1, 1.15]]
  const stress = tissue.internalForces(body, p)
  assert.ok(stress.energy > 0)
  assert.deepEqual(stress.masses, [0.25, 0.25, 0.25, 0.25])
  for (let j = 0; j < 3; j++) {
    near(
      stress.forces.reduce((s, f) => s + f.value[j], 0),
      0,
    )
    for (let i = 0; i < 4; i++) {
      const h = 1e-5
      const energy = (delta: number) =>
        tissue.internalForces(
          body,
          p.map((row, a) => row.map((v, b) => v + (a === i && b === j ? delta : 0))),
        ).energy
      near(stress.forces[i].value[j], -(energy(h) - energy(-h)) / (2 * h), 1e-7)
    }
  }
  const rigid = tissue.internalForces(body, [
    [2, 2, 2],
    [2, 3, 2],
    [1, 2, 2],
    [2, 2, 3],
  ])
  near(rigid.energy, 0)
  const next = tissue.advance(
    body,
    { positions: p, velocities: rest.map(() => O) },
    1 / 60,
    4,
    [0, 1, 2],
  )
  assert.ok(next.energy < stress.energy)
  assert.deepEqual(next.positions[0], O)
  assert.throws(
    () => tissue.advance(body, { positions: p, velocities: rest.map(() => O) }, 1 / 60, 5),
    /stepBudget/,
  )
})
test('K | active contraction, passive resistance and saturation produce opposite endpoint forces', () => {
  const m = muscle.attach(
    { joint: 'a', local: O },
    { joint: 'b', local: X },
    muscle.fiber(X, muscle.define('m', 1, [1])),
  )
  const law = { optimalForce: 10, maximum: 11, shorteningSpeed: 2, passive: 8, width: 0.5 }
  const hot = muscle.activate(1, m)
  const peak = muscle.response(m, hot, 1, 0, law)
  near(peak.tension, 10)
  near(peak.forces![0].force.value[0] + peak.forces![1].force.value[0], 0)
  near(muscle.response(m, hot, 1, -2, law).tension, 0)
  near(muscle.response(m, muscle.activate(0, m), 1.5, 0, law).tension, 2)
  assert.ok(muscle.response(m, hot, 1, 2, law).saturation > 0)
})
test('O | projected guide contacts preserve length across substeps and reject impossible root contact', () => {
  const root = strand.root(0, X, sheet, 'strand')
  const guide = strand.guide(root, [O, Y], 0.02)
  const state = { tick: 0, guides: [guide], velocities: { strand: [O, O] } }
  const obstacle = { center: [0.02, 1, 0], radius: 0.15 }
  const method = { tick: 1, dt: 1 / 60, damping: 0.1, substeps: 4, spheres: [obstacle] }
  const next = strand.simulate(state, O, method)
  near(Math.hypot(...next.guides[0].knots[1]), 1)
  assert.deepEqual(next.guides[0].knots[0], O)
  assert.equal(strand.collide([obstacle], next.guides).length, 0)
  assert.deepEqual(strand.simulate(JSON.parse(JSON.stringify(state)), O, method), next)
  assert.throws(
    () => strand.simulate(state, O, { ...method, spheres: [{ ...obstacle, center: O }] }),
    /rootCollision/,
  )
})
test('D/Q | split faces preserve independent corner deltas and resolve a locked influence explicitly', () => {
  const recipe: Remesh = {
    revision: 2,
    topology: 2,
    parents: {
      A: [{ key: 'A', factor: 1 }],
      B: [{ key: 'B', factor: 1 }],
      C: [{ key: 'C', factor: 1 }],
      D: [{ key: 'D', factor: 1 }],
      M: [
        { key: 'A', factor: 0.75 },
        { key: 'B', factor: 0.25 },
      ],
    },
    faces: [
      { key: 't1', source: 'top', points: ['A', 'M', 'C'] },
      { key: 't2', source: 'top', points: ['M', 'B', 'C'] },
      { key: 'b1', source: 'bottom', points: ['B', 'M', 'D'] },
      { key: 'b2', source: 'bottom', points: ['M', 'A', 'D'] },
    ],
  }
  const { map, geometry: split } = geometry.remesh(sheet, recipe)
  const delta = morph.target('seam', sheet, {
    normals: [X, Y, Z, Z, O, O],
    tangents: [Y, Y, Y, Z, Z, Z],
  })
  const moved = morph.transfer(map, delta).value
  assert.deepEqual(split.positions[4], [0.25, 0, 0])
  assert.deepEqual(split.uv![1], [0.25, 0])
  assert.deepEqual(split.uv![7], [0.25, 0.5])
  assert.deepEqual(moved.deltas.normals![1], [0.75, 0.25, 0])
  assert.deepEqual(moved.deltas.normals![7], [0, 0, 0.25])
  assert.deepEqual(moved.deltas.tangents![1], Y)
  assert.deepEqual(moved.deltas.tangents![7], Z)
  const rows = skin.weights.fromSegments({ A: 0, B: 0.5, C: 0.5, D: 0 }, 'base', 'tip', sheet)
  const binding = skin.bind(sheet, ['base', 'tip'], rows)
  const inherited = skin.transfer(map, split, binding).value
  assert.deepEqual(
    inherited.rows.filter((r) => r.vertexKey === 'M').map((r) => r.weight),
    [0.875, 0.125],
  )
  const locked = skin.bind(
    sheet,
    ['base', 'tip'],
    rows.map((r) => ({ ...r, locked: r.vertexKey === 'A' })),
  )
  assert.throws(() => skin.transfer(map, split, locked), /skin.locked/)
  const explicit = skin.transfer(map, split, locked, { M: 'A' }).value
  assert.deepEqual(
    explicit.rows.filter((r) => r.vertexKey === 'M').map((r) => r.weight),
    [1, 0],
  )
  assert.throws(() => skin.transfer(map, split, locked, { M: 'C' }), /skin.selection/)
  assert.throws(
    () =>
      geometry.remesh(sheet, {
        ...recipe,
        faces: [{ key: 'mixed', source: 'top', points: ['A', 'M', 'D'] }],
      }),
    /geometry.island/,
  )
  assert.throws(
    () =>
      geometry.remesh(sheet, {
        ...recipe,
        faces: [{ key: 'wrong', source: 'top', points: ['A', 'C', 'M'] }],
      }),
    /geometry.winding/,
  )
})

function patch(point: Vec3) {
  const geometryWithPoint = geometry.create({
    key: 'patch',
    pointKeys: ['a', 'b', 'c', 'point', 'free'],
    faceKeys: ['triangle'],
    positions: [O, X, Y, point, [1, 1, 2]],
    corners: [0, 1, 2],
  })
  return cloth.thickness(
    0.1,
    cloth.define(
      geometryWithPoint,
      [
        [0, 1, 2],
        [3, 4],
      ],
      5,
    ),
  )
}
const freeLoads = [...loads, dynamics.force(O)],
  probe = { point: 3, face: 0 }
test('N | two-sided triangle contacts distribute normal impulses by barycentric weight and inverse mass', () => {
  for (const side of [1, -1]) {
    const c = patch([0.25, 0.25, 0.05 * side])
    const weighted = {
      ...c,
      particles: c.particles.map((p, i) => ({ ...p, inverseMass: [1, 2, 4, 0.5, 1][i] })),
    }
    const rules = cloth.surfaceContacts([probe, { point: 0, face: 0 }, probe], 1, c)
    assert.equal(rules.length, 1)
    const result = cloth.step(weighted, freeLoads, rules)
    assert.equal(result.contacts.length, 1)
    const { contact } = result.contacts[0]
    assert.deepEqual(contact.weights, [0.5, 0.25, 0.25])
    near(contact.normal[2], side)
    const impulse = 0.05 / (0.5 + 1 * 0.5 ** 2 + 2 * 0.25 ** 2 + 4 * 0.25 ** 2)
    near(result.lambda[0], impulse)
    const [a, b, d, p] = result.surface.positions.map((v) => v[2] * side)
    near(a, -0.5 * impulse)
    near(b, -0.25 * 2 * impulse)
    near(d, -0.25 * 4 * impulse)
    near(p, 0.05 + 0.5 * impulse)
    near(p - 0.5 * a - 0.25 * b - 0.25 * d, 0.1)
    assert.deepEqual(cloth.step(weighted, freeLoads, rules), result)
    assert.throws(
      () =>
        cloth.step(
          { ...c, particles: c.particles.map((p) => ({ ...p, inverseMass: 0 })) },
          freeLoads,
          rules,
        ),
      /cloth.infeasible/,
    )
  }
})
test('N | collision candidates exclude face membership and one-ring neighbors, sort by keys, and enforce a complete budget', () => {
  const c = patch([0.25, 0.25, 0.05]),
    other = { point: 4, face: 0 }
  assert.deepEqual(
    cloth.surfaceContacts([probe, other], 2, c),
    cloth.surfaceContacts([other, probe], 2, c),
  )
  assert.deepEqual(cloth.surfaceContacts([{ point: 1, face: 0 }], 0, c), [])
  assert.deepEqual(cloth.surfaceContacts([probe], 0, clothState), [])
  const adjacent = cloth.define(
    c.geometry,
    [
      [0, 1, 2],
      [0, 3, 4],
    ],
    5,
  )
  assert.deepEqual(cloth.surfaceContacts([probe], 0, adjacent), [])
  const plan = cloth.surfaceContacts([probe], 1, c)
  assert.throws(() => cloth.step(cloth.thickness(0.2, c), freeLoads, plan), /cloth.staleCandidate/)
  assert.throws(
    () => cloth.step({ ...c, geometry: { ...c.geometry, revision: 'new' } }, freeLoads, plan),
    /cloth.staleCandidate/,
  )
  assert.throws(() => cloth.surfaceContacts([probe, other], 1, c), /cloth.budget/)
  assert.throws(() => cloth.surfaceContacts([{ point: 3, face: 1 }], 1, c), /cloth.index/)
})
test('N | fast particles cannot tunnel through either side of a moving triangle', () => {
  for (const side of [1, -1]) {
    const c = patch([0.25, 0.25, side])
    const run = (x: number) => {
      const moving = {
        ...c,
        particles: c.particles.map((p, i): Particle => ({
          ...p,
          position: i === 3 ? [x, x, side] : p.position,
          velocity: [0, 0, side * (i === 3 ? -120 : 30)],
        })),
      }
      return cloth.step(moving, freeLoads, cloth.surfaceContacts([probe], 1, moving))
    }
    const result = run(0.25)
    const { contact } = result.contacts[0]
    near(contact.time, 0.9 / (2 + 0.5))
    near(contact.normal[2], side)
    const impulse = (0.1 + 1.5) / (1 + 0.5 ** 2 + 0.25 ** 2 + 0.25 ** 2)
    near(result.lambda[0], impulse)
    const [a, b, d, p] = result.surface.positions.map((v) => v[2] * side)
    near(p - 0.5 * a - 0.25 * b - 0.25 * d, 0.1)
    near(a + b + d + p, 0.5)
    assert.equal(run(0.8).contacts.length, 0)
  }
})
test('N | swept triangle tests the hit footprint even when the endpoint projects outside', () => {
  const c = patch([0.25, 0.25, 1])
  const moving = {
    ...c,
    particles: c.particles.map((p, i): Particle =>
      i === 3 ? { ...p, velocity: [60, 0, -240] } : { ...p, inverseMass: 0 },
    ),
  }
  const result = cloth.step(moving, freeLoads, cloth.surfaceContacts([probe], 1, moving))
  const { contact } = result.contacts[0]
  near(contact.time, 0.225)
  near(contact.weights[0], 0.275)
  near(contact.weights[1], 0.475)
  near(contact.weights[2], 0.25)
  near(result.surface.positions[3][2], 0.1)
  near(result.surface.positions[3][0], 1.25)
})
test('C | a weight grid must match the requested revision, units and validity interval', () => {
  const domain = { space: 'world', revision: 'r', clock: 'sec' }
  const grid = field.scalar({
    ...domain,
    unit: 'ratio',
    origin: O,
    step: [1, 1, 1],
    size: [2, 2, 2],
    values: [0, 1, 0, 1, 0, 1, 0, 1],
    sampledAt: 0,
    expiresAt: 1,
  })
  const at = { ...domain, at: 1, points: { p: [0.25, 0.75, 0.5] as Vec3 } }
  near(weight.fromField(grid, at).p, 0.25)
  assert.throws(() => weight.fromField(grid, { ...at, at: 2 }), /field.expired/)
  assert.throws(() => weight.fromField(grid, { ...at, revision: 'old' }), /weight.field/)
  assert.throws(() => weight.fromField({ ...grid, unit: 'm' }, at), /weight.field/)
})
test('F | morph payload measures angular as well as point errors on the applied surface', () => {
  const target = morph.target('normals', sheet, { normals: Array(6).fill([0.1, 0, 0]) })
  const compressed = morph.compress('float32', 1e-6, target)
  assert.equal(compressed.data.length, 18)
  assert.equal(compressed.data[0], Math.fround(0.1))
  assert.equal(compressed.positionError, 0)
  assert.ok(compressed.angleError > 0)
  assert.throws(() => morph.compress('float32', 1e-6, target, 0), /morph.angleError/)
})
test('N | a deforming triangle detects the first of two interior crossings with equal endpoint signs', () => {
  // A=0, B=(1,0,t), C=(0,1+t,0), P=(.1+.5t,.1,-.09375+.6t).
  // det(P,B,C)=(1+t)(-.09375+.5t-.5t²) vanishes at -1, .25 and .75.
  // At t=1/8, signed plane distance = (-.09375 + .5t - .5t²)/sqrt(1+t²).
  const t = 1 / 8
  const c = cloth.thickness(
    (0.09375 - 0.5 * t + 0.5 * t * t) / Math.hypot(1, t),
    patch([0.1, 0.1, -0.09375]),
  )
  const velocities: Vec3[] = [O, [0, 0, 60], [0, 60, 0], [30, 0, 36], O]
  const moving = { ...c, particles: c.particles.map((p, i) => ({ ...p, velocity: velocities[i] })) }
  const result = cloth.step(moving, freeLoads, cloth.surfaceContacts([probe], 1, moving))
  const { contact } = result.contacts[0]
  near(contact.time, t)
  near(contact.weights[1], (0.1 + 0.5 * t + t * (-0.09375 + 0.6 * t)) / (1 + t * t))
  near(contact.weights[2], 0.1 / (1 + t))
  near(contact.normal[2], -1 / Math.hypot(1, t))
  assert.ok(result.lambda[0] > 0)
})
test('K | corotated strain removes rigid rotation and resolves a single stretch by its compliance', () => {
  const modulus = 10800,
    bulk = 21600
  const body = softBody.elasticity('corotated', modulus, softBody.define(cells, rest, 4))
  const tick = (z: number) =>
    softBody.advance(body, [pos(O, 0), pos(Y, 0), pos([-1, 0, 0], 0), pos([0, 0, z])], loads, {
      bulk,
      iterations: 1,
    })
  const rigid = tick(1)
  near(rigid.lambda[0], 0)
  near(rigid.lambda[1], 0)
  const stretched = tick(1.3)
  // ||F-R|| = .3 and the last free vertex lies on the unit z gradient.
  const strainImpulse = -0.3 / (1 + 3600 / (modulus / 6))
  near(stretched.lambda[0], strainImpulse)
  const volumeImpulse = -((0.3 + strainImpulse) / 6) / (1 / 36 + 3600 / (6 * bulk))
  near(stretched.lambda[1], volumeImpulse)
  near(stretched.points[3].position[2], 1.3 + strainImpulse + volumeImpulse / 6)
})

test('N | disjoint swept edges collide at the first common point and preserve center of mass', () => {
  const g = geometry.create({
    key: 'edges',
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
      g,
      [
        [0, 1],
        [2, 3],
      ],
      4,
    ),
  )
  const moving = {
    ...c,
    particles: c.particles.map((p, i): Particle => ({ ...p, velocity: [0, 0, i < 2 ? -120 : 30] })),
  }
  const pair = { a: [0, 1], b: [2, 3] } as const
  const rules = cloth.edgeContacts([pair, { a: [3, 2], b: [1, 0] }], 1, c)
  assert.equal(rules.length, 1)
  const out = cloth.step(moving, loads, rules)
  const { contact } = out.contacts[0]
  assert.equal(contact.feature, 'edgeEdge')
  near(contact.time, 0.36)
  assert.deepEqual(contact.weights, [0.5, 0.5, 0.5, 0.5])
  near(out.lambda[0], 1.6)
  const [a, b, d, e] = out.surface.positions.map((p) => p[2])
  near(a + b + d + e, -1)
  near(a - d, 0.1)
  const connected = cloth.define(g, [[0, 1, 2, 3]], 4)
  assert.deepEqual(cloth.edgeContacts([pair], 0, connected), [])
  assert.throws(() => cloth.edgeContacts([pair], 0, c), /cloth.budget/)
  assert.throws(() => cloth.edgeContacts([pair], 1, c, -1), /cloth.friction/)
  assert.throws(() => cloth.edgeContacts([{ a: [0, 2], b: [2, 3] }], 1, c), /cloth.edge/)
  const off = {
    ...moving,
    particles: moving.particles.map((p, i): Particle =>
      i < 2 ? p : { ...p, position: [2, p.position[1], 0] },
    ),
  }
  assert.equal(cloth.step(off, loads, rules).contacts.length, 0)
})
test('N | accumulated edge friction remains bounded over repeated sweeps', () => {
  const g = geometry.create({
    key: 'edges',
    positions: [
      [-1, 0, 0.05],
      [1, 0, 0.05],
      [0, -1, 0],
      [0, 1, 0],
    ],
  })
  const c = cloth.thickness(
    0.1,
    cloth.define(
      g,
      [
        [0, 1],
        [2, 3],
      ],
      4,
    ),
  )
  const moving = {
    ...c,
    particles: c.particles.map((p, i): Particle => ({ ...p, velocity: [i < 2 ? 12 : 0, 0, 0] })),
  }
  const rules = cloth.edgeContacts([{ a: [0, 1], b: [2, 3] }], 1, c, 0.4)
  const out = cloth.step(moving, loads, rules, 1, 8)
  near(out.lambda[0], 0.05 / (4 * 0.5 ** 2))
  near(out.contacts[0].tangent[0], -0.4 * out.lambda[0])
  near(
    out.surface.positions.reduce((s, v) => s + v[0], 0),
    0.4,
  )
})
test('N | vertex friction sticks below its Coulomb limit and slides at the limit', () => {
  const c = patch([0.25, 0.25, 0.05])
  const run = (speed: number, mu: number) => {
    const moving = {
      ...c,
      particles: c.particles.map((p, i): Particle =>
        i === 3 ? { ...p, velocity: [speed, 0, 0] } : { ...p, inverseMass: 0 },
      ),
    }
    return cloth.step(moving, freeLoads, cloth.surfaceContacts([probe], 1, c, mu), 1, 8)
  }
  const sliding = run(6, 0.4)
  near(sliding.lambda[0], 0.05)
  near(sliding.contacts[0].tangent[0], -0.02)
  near(sliding.surface.positions[3][0], 0.33)
  const sticking = run(0.6, 0.4)
  near(sticking.contacts[0].tangent[0], -0.01)
  near(sticking.surface.positions[3][0], 0.25)
  near(run(6, 0).surface.positions[3][0], 0.35)
  assert.throws(() => run(6, NaN), /cloth.friction/)
})
test('N | parallel overlapping edges crossing sideways use their shared interval midpoint', () => {
  const g = geometry.create({
    key: 'parallel',
    positions: [
      [-1, 0, 1],
      [1, 0, 1],
      [1, 0, 0],
      [-1, 0, 0],
    ],
  })
  const c = cloth.thickness(
    0.1,
    cloth.define(
      g,
      [
        [0, 1],
        [2, 3],
      ],
      4,
    ),
  )
  const moving = {
    ...c,
    particles: c.particles.map((p, i): Particle => ({ ...p, velocity: [0, 0, i < 2 ? -180 : 0] })),
  }
  const rules = cloth.edgeContacts([{ a: [0, 1], b: [2, 3] }], 1, c)
  const out = cloth.step(moving, loads, rules)
  near(out.contacts[0].contact.time, 0.9 / 3)
  assert.deepEqual(out.contacts[0].contact.weights, [0.5, 0.5, 0.5, 0.5])
  near(out.surface.positions[0][2] - out.surface.positions[2][2], 0.1)
})
