import assert from 'node:assert/strict'
import test from 'node:test'
import { geometry, type Cell } from 'everlight-engine/geometry'
import { quat } from 'everlight-engine/spatial'
import { curve } from 'everlight-engine/curves'
import { dynamics } from '@everlight/dynamics'
import { cloth, softBody } from '@everlight/cloth'
import { deform, muscle, tendon, tissue } from '@everlight/tissue'
import { deform as surface } from '@everlight/deformation'

const g = geometry.create({
  key: 'tetra',
  positions: [
    [0, 0, 0],
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
  ],
  corners: [0, 2, 1, 0, 1, 3, 0, 3, 2, 1, 2, 3],
})
const cells: Cell[] = [[0, 1, 2, 3]]
test('K | D9 radius increases by sqrt(2) at half length, forces are independent of the visual correction', () => {
  const m = muscle.fiber([1, 0, 0], muscle.define('arm', 2, [1, 1]))
  const a = muscle.activate(1, m)
  const half = muscle.contract(
    a,
    curve.keyframes(
      [
        { x: 0, y: 1 },
        { x: 1, y: 0.5 },
      ],
      'activation',
      'ratio',
    ),
    m,
  )
  assert.equal(half, 1)
  assert.equal(muscle.bulge(half, Math.PI * 2, m) / muscle.bulge(m.length, Math.PI * 2, m), Math.SQRT2)
  const law = tendon.define(1, { maximum: 100, stiffness: 50, damping: 0.5 })
  const forces = muscle.force(muscle.tension(1.5, 0, law), m.fiber!, {
    origin: { joint: 'upper', local: [0, 0, 0] },
    insertion: { joint: 'wrist', local: [0, 0, 0] },
  })
  assert.equal(forces[0].force.value[0], 25)
  assert.equal(forces[1].force.value[0], -25)
  const changed = deform.muscle(a, { key: 'arm', geometry: g, offsets: g.positions, maximum: 1 }, g)
  assert.equal(changed.positions[1][0], 2)
  assert.equal(g.positions[1][0], 1)
  assert.throws(() => muscle.bulge(0, 2, m), /tissue.positive/)
  assert.throws(() => muscle.fiber([3, 0, 0], m), /tissue.fiber/)
})
test('K | tissue embedding and soft body reject an inverted tetrahedron', () => {
  const body = tissue.define(cells, g.positions, { modulus: 10, density: 1, bulk: 20 })
  const b = tissue.bind(
    g,
    body,
    g.pointKeys.map((_, i) => ({ cell: 0, weights: g.pointKeys.map((_, j) => Number(i === j)) })),
  )
  const next = surface.translate([2, 3, 4], g)
  assert.deepEqual(deform.tissue(next.positions, b, g).positions, next.positions)
  const inverted = surface.scale([0, 0, 0], [-1, 1, 1], g)
  assert.throws(() => deform.tissue(inverted.positions, b, g), /invertedCell/)
  const soft = softBody.define(cells, g.positions, 1)
  assert.equal(softBody.volume(1 / 6, soft).residual, 0)
  assert.throws(() => softBody.volume(1 / 6, soft, inverted.positions), /invertedCell/)
  assert.equal(softBody.fracture(0.2, [{ a: 0, b: 1, strain: 0.5 }], soft).breaks.length, 1)
  const loads = softBody.pressure(1, g)
  for (let j = 0; j < 3; j++) assert.ok(Math.abs(loads.reduce((s, f) => s + f.value[j], 0)) < 1e-12)
  const rotated = surface.rotate([0, 0, 0], quat.fromAxisAngle([0, 0, 1], Math.PI / 2), next)
  for (const { index, goal } of softBody.shapeMatching([[0, 1, 2, 3]], g, rotated)[0])
    assert.ok(Math.hypot(...goal.map((v, j) => v - rotated.positions[index][j])) < 1e-10)
})
test('N | XPBD keeps multipliers across iterations, fixed seams and pair budgets fail explicitly', () => {
  const geo = geometry.create({
    key: 'rope',
    positions: [
      [0, 0, 0],
      [1.2, 0, 0],
    ],
  })
  const sheet = cloth.pin([{ index: 0, position: [0, 0, 0] }], cloth.define(geo, [[0, 1]], 2))
  const links = cloth.stretch([{ i: 0, j: 1, rest: 1 }], 1 / 3600)
  const loads = [dynamics.force([0, 0, 0]), dynamics.force([0, 0, 0])]
  const result = cloth.step(sheet, loads, links, 1, 2)
  assert.ok(Math.abs(result.lambda[0] + 0.1) < 1e-12)
  assert.ok(Math.abs(result.surface.positions[1][0] - 1.1) < 1e-12)
  assert.deepEqual(cloth.selfCollision([[0, 1]], 0, sheet), [])
  assert.throws(() => cloth.step(sheet, loads, links, 5), /motion.stepBudget/)
  const fixed = cloth.pin([{ index: 1, position: [1.2, 0, 0] }], sheet)
  assert.throws(() => cloth.step(fixed, loads, links), /infeasible/)
  assert.throws(() => cloth.seam([0], [1], []), /cloth.seam/)
  const panel = cloth.define(g, [[0, 1, 2, 3]], 4)
  assert.throws(
    () =>
      cloth.selfCollision(
        [
          [0, 2],
          [1, 3],
        ],
        1,
        panel,
      ),
    /cloth.budget/,
  )
})
