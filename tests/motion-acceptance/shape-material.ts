import assert from 'node:assert/strict'
import { check } from './check.js'
import { geometry, type Cell } from 'everlight-engine/geometry'
import { curve } from 'everlight-engine/curves'
import type { Vec3 } from 'everlight-engine/spatial'
import { muscle, tendon, tissue, deform } from '@everlight/tissue'
import { cloth, softBody } from '@everlight/cloth'

const eq: typeof assert.deepEqual = assert.deepEqual
const O: Vec3 = [0, 0, 0],
  X: Vec3 = [1, 0, 0],
  Y: Vec3 = [0, 1, 0],
  Z: Vec3 = [0, 0, 1]
const origin = { joint: 'A', local: O },
  insertion = { joint: 'B', local: X },
  mount = { origin, insertion }
const m = muscle.define('arm', 2, [1, 1]),
  attached = muscle.attach(origin, insertion, m)
const active = muscle.activate(1, m)
const response = curve.keyframes(
  [
    { x: 0, y: 1 },
    { x: 1, y: 0.5 },
  ],
  'activation',
  'ratio',
)
const law = { stiffness: 4, damping: 0, maximum: 8 }
const t = tendon.define(1, law)
check(
  642,
  () => eq(muscle.define('m', 2, [1, 1]).length, 2),
  () => eq(muscle.define('m', 1, [1]).sections, [1]),
  () => muscle.define('m', 0, [1]),
)
check(
  643,
  () => eq(muscle.attach(origin, insertion, m).mount, mount),
  () => eq(muscle.attach(insertion, origin, m).mount?.origin.joint, 'B'),
  () => muscle.attach(origin, origin, m),
)
check(
  644,
  () => eq(muscle.fiber(X, m).fiber, X),
  () => eq(muscle.fiber([-1, 0, 0], m).fiber, [-1, 0, 0]),
  () => muscle.fiber(O, m),
)
check(
  645,
  () => eq(muscle.activate(0.5, m).amount, 0.5),
  () => eq(muscle.activate(2, m).saturation, 1),
  () => muscle.activate(Infinity, m),
)
check(
  646,
  () => eq(muscle.contract(active, response, m), 1),
  () => eq(muscle.contract({ ...active, amount: 0 }, response, m), 2),
  () => muscle.contract(active, curve.constant(0.5), m),
)
check(
  647,
  () => eq(muscle.relax({ previous: active, dt: 1, tau: 1 }, m).amount, Math.exp(-1)),
  () => eq(muscle.relax({ previous: { ...active, amount: 0 }, dt: 1, tau: 1 }, m).amount, 0),
  () => muscle.relax({ previous: active, dt: 1, tau: 0 }, m),
)
check(
  648,
  () => eq(muscle.bulge(1, Math.PI * 2, m), Math.SQRT2),
  () => eq(muscle.bulge(2, Math.PI * 2, m), 1),
  () => muscle.bulge(0, 1, m),
)
check(
  649,
  () => eq(muscle.tension(2, 0, t), 4),
  () => eq(muscle.tension(20, 1, t), 8),
  () => muscle.tension(1, NaN, t),
)
check(
  650,
  () => eq(muscle.force(3, X, mount)[1].force.value[0], -3),
  () => eq(muscle.force(0, Y, mount)[0].force.value[1], 0),
  () => muscle.force(-1, X, mount),
)
check(
  651,
  () => eq(tendon.define(2, law).rest, 2),
  () => eq(tendon.define(1, law).damping, 0),
  () => tendon.define(0, law),
)
check(
  652,
  () => eq(tendon.attach(mount, m, t).muscle.mount, mount),
  () => eq(tendon.attach(mount, attached, t).tendon, t),
  () => tendon.attach({ origin: insertion, insertion: origin }, attached, t),
)
const cells: Cell[] = [[0, 1, 2, 3]],
  rest = [O, X, Y, Z],
  material = { density: 1, modulus: 10, bulk: 20 }
const flipped = [O, Y, X, Z],
  moved = [O, [1.5, 0, 0], Y, Z]
const tissueBody = tissue.define(cells, rest, material)
const g = geometry.create({
  key: 'tetra',
  positions: rest,
  corners: [0, 2, 1, 0, 1, 3, 0, 3, 2, 1, 2, 3],
})
const open = geometry.create({ key: 'open', positions: rest, corners: [0, 1, 2] })
const edge = [{ a: 0, b: 1, normal: Y }]
const coords = rest.map((_, i) => ({ cell: 0, weights: rest.map((_, j) => Number(i === j)) }))
const embedded = tissue.bind(g, tissueBody, coords)
const surface = { key: 'arm', geometry: g, offsets: rest, maximum: 1 }
check(
  653,
  () => eq(tissue.define(cells, rest, material).cells, cells),
  () => eq(tissue.define(cells, rest, { ...material, density: 0.001 }).material.density, 0.001),
  () => tissue.define(cells, flipped, material),
)
check(
  654,
  () => eq(tissue.elasticity(4, tissueBody).material.modulus, 4),
  () => eq(tissue.elasticity(0.01, tissueBody).material.modulus, 0.01),
  () => tissue.elasticity(0, tissueBody),
)
check(
  655,
  () => eq(tissue.compressibility(12, tissueBody).material.bulk, 12),
  () => eq(tissue.compressibility(0.1, tissueBody).material.bulk, 0.1),
  () => tissue.compressibility(Infinity, tissueBody),
)
check(
  656,
  () => eq(tissue.slide(edge, 0.2, tissueBody)[0].tangent, X),
  () => eq(tissue.slide(edge, 0, tissueBody)[0].friction, 0),
  () => tissue.slide(edge, 2, tissueBody),
)
check(
  657,
  () => eq(tissue.bind(g, tissueBody, coords).locations, coords),
  () => eq(tissue.bind(g, tissueBody, coords).locations[0].weights, [1, 0, 0, 0]),
  () => tissue.bind(g, tissueBody, coords.slice(1)),
)
check(
  658,
  () => eq(deform.muscle(active, surface, g).positions[1], [2, 0, 0]),
  () => eq(deform.muscle({ ...active, amount: 0 }, surface, g).positions, rest),
  () => deform.muscle(active, { ...surface, key: 'leg' }, g),
)
check(
  659,
  () => eq(deform.tissue(moved, embedded, g).positions, moved),
  () => eq(deform.tissue(rest, embedded, g).positions, rest),
  () => deform.tissue(flipped, embedded, g),
)

const panels = [[0, 1, 2, 3]],
  sheet = cloth.define(g, panels, 4),
  pin = { index: 0, position: O }
const edges = [{ i: 0, j: 1, rest: 1 }]
const body = softBody.define(cells, rest, 1)
const bond = [{ a: 0, b: 1, strain: 0.5 }]
check(
  913,
  () => eq(cloth.define(g, panels, 4).particles.length, 4),
  () => eq(cloth.define(g, [[0, 1]], 4).particles[0].inverseMass, 1),
  () => cloth.define(g, panels, 0),
)
check(
  914,
  () => eq(cloth.pin([pin], sheet).particles[0].inverseMass, 0),
  () => eq(cloth.pin([], sheet).particles, sheet.particles),
  () => cloth.pin([pin, pin], sheet),
)
check(
  915,
  () => eq(cloth.stretch(edges, 0.25)[0].compliance, 0.25),
  () => eq(cloth.stretch(edges, 0)[0].compliance, 0),
  () => cloth.stretch(edges, -1),
)
check(
  916,
  () => eq(cloth.shear(cells, 0.2, rest).length, 2),
  () => eq(cloth.shear(cells, 0, rest)[0].rest, 1),
  () => cloth.shear(cells, 1, [X, Y, Z]),
)
check(
  917,
  () => assert.ok(Math.abs(cloth.bend([[0, 1]], 0, g)[0].angle) > 0),
  () => eq(cloth.bend([], 0, g), []),
  () => cloth.bend([[0, 0]], 0, g),
)
check(
  918,
  () => eq(cloth.seam([0, 1], [2, 3], [1, 0])[0].j, 3),
  () => eq(cloth.seam([0], [1], [0])[0].rest, 0),
  () => cloth.seam([0, 1], [2, 3], [0, 0]),
)
check(
  919,
  () => eq(cloth.thickness(0.3, sheet).thickness, 0.3),
  () => eq(cloth.thickness(0.001, sheet).thickness, 0.001),
  () => cloth.thickness(0, sheet),
)
check(
  920,
  () => eq(cloth.selfCollision([[0, 2]], 1, cloth.thickness(2, sheet))[0].depth, 1),
  () => eq(cloth.selfCollision([[0, 1]], 0, sheet), []),
  () => cloth.selfCollision([[0, 2]], 0, sheet),
)
check(
  921,
  () => eq(cloth.aerodynamics(Y, [Y], [O], 2)[0].value, Y),
  () => eq(cloth.aerodynamics(Y, [Y], [Y])[0].value, O),
  () => cloth.aerodynamics(Y, [O], [O]),
)
check(
  922,
  () => eq(cloth.tether(1, 0, 2).max, 2),
  () => eq(cloth.tether(1, 0, 0.001).kind, 'maximum'),
  () => cloth.tether(0, 0, 1),
)
check(
  923,
  () => eq(softBody.define(cells, rest, 2).mass, 2),
  () => eq(softBody.define(cells, rest, 0.01).revision, 1),
  () => softBody.define(cells, flipped, 1),
)
check(
  924,
  () => eq(softBody.elasticity('linear', 5, body).modulus, 5),
  () => eq(softBody.elasticity('corotated', 0.001, body).model, 'corotated'),
  () => softBody.elasticity('linear', 0, body),
)
check(
  925,
  () => eq(softBody.volume(1 / 6, body, moved).current, 0.25),
  () => eq(softBody.volume(1 / 6, body).residual, 0),
  () => softBody.volume(1 / 6, body, flipped),
)
check(
  926,
  () => eq(softBody.shapeMatching(cells, g, g)[0][1].goal, X),
  () => eq(softBody.shapeMatching([[0, 1, 2]], g, g)[0].length, 3),
  () => softBody.shapeMatching([[0, 1]], g, g),
)
check(
  927,
  () => eq(softBody.pressure(6, g)[1].value[0], 1),
  () => eq(softBody.pressure(0, g)[1].value[0], 0),
  () => softBody.pressure(1, open),
)
check(
  928,
  () => eq(softBody.plasticity(0, 1, body, moved).rest, moved),
  () => eq(softBody.plasticity(1, 0, body, moved).rest, rest),
  () => softBody.plasticity(-1, 0.1, body, moved),
)
check(
  929,
  () => eq(softBody.fracture(0.2, bond, body).breaks, bond),
  () => eq(softBody.fracture(0.5, bond, body).breaks, bond),
  () => softBody.fracture(0, bond, body),
)
