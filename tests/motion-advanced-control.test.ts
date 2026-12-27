import assert from 'node:assert/strict'
import test from 'node:test'
import type { Vec3 } from 'everlight-engine/spatial'
import { dynamics, type ContactSet, type Particle } from '@everlight/dynamics'
import { controller, type Mechanism, type Recovery } from '@everlight/physical-control'
import { secondary } from '@everlight/secondary'
import { balance, contact } from '@everlight/contact'

const zero: Vec3 = [0, 0, 0],
  y: Vec3 = [0, 1, 0]
function near(x: number, y: number) {
  assert.ok(Math.abs(x - y) <= 1e-9, JSON.stringify({ x, y }))
}
const point = (position: Vec3, velocity: Vec3 = zero, inverseMass = 1): Particle => ({
  position,
  velocity,
  inverseMass,
})
test('M | three support dimensions, platform-relative capture point, step and brace intents', () => {
  const h = [
    [1, 1],
    [1, -1],
    [-1, 1],
    [-1, -1],
  ] as const
  const state = { center: y, velocity: [4, 0, 0] as Vec3, gravity: 4 }
  assert.deepEqual(
    contact.supportPolygon(
      [
        [0, 0],
        [0, 0],
      ],
      true,
    ),
    [[0, 0]],
  )
  assert.equal(balance.margin([[0, 0]], [3, 4]), -5)
  assert.equal(
    balance.margin(
      [
        [-1, 0],
        [1, 0],
      ],
      [0, 1],
    ),
    -1,
  )
  assert.equal(
    balance.validate(
      [
        [-1, 0],
        [1, 0],
      ],
      [0, 0],
    ),
    true,
  )
  const r = balance.validate(h, state)
  assert.deepEqual(r.capture, [2, 0])
  assert.equal(r.staticMargin, 1)
  assert.equal(r.dynamicMargin, -1)
  assert.equal(balance.stability(h, { ...state, supportVelocity: state.velocity }).dynamicStable, true)
  for (const [step, brace, mode] of [
    [1, 2, 'step'],
    [0.2, 1, 'brace'],
    [0.2, 0.2, 'fall'],
  ] as const)
    assert.equal(balance.planRecovery(h, state, { step, brace }).mode, mode)
  assert.throws(() => balance.stability(h, { ...state, floor: 1 }), /height/)
})
test('N | Verlet resolves a known constant force and unique impulse keys survive rollback', () => {
  const p = point(zero)
  const r = dynamics.verlet(p, [-0.25, 0, 0], [0, -4, 0], 0.25)
  assert.deepEqual(r.point.position, [0.25, -0.25, 0])
  const event = { key: 'kick:7', value: [3, 0, 0] as Vec3 }
  const first = dynamics.impulses(p, [event, event])
  assert.deepEqual(first.point.velocity, [3, 0, 0])
  assert.deepEqual(dynamics.impulses(first.point, [event], first.ledger), first)
  assert.throws(() => dynamics.impulses(p, [event, { ...event, value: y }]), /duplicate/)
  assert.deepEqual(p.velocity, zero)
})
test('N | swept sphere and pair contact prevent crossing, preserve pair momentum and exchange speed', () => {
  const p = point([-2, 0, 0], [4, 0, 0])
  const set: ContactSet = {
    budget: 1,
    rules: [{ key: 'head', kind: 'sphere', i: 0, center: zero, radius: 1, restitution: 0.5 }],
  }
  const wall = secondary.chain([p], [], zero, 1, 1, set)
  near(wall.points[0].position[0], -1)
  near(wall.points[0].velocity[0], -2)
  const pair: ContactSet = {
    budget: 1,
    rules: [{ key: 'hands', kind: 'pair', i: 0, j: 1, distance: 1, restitution: 1 }],
  }
  const other = point([2, 0, 0], [-4, 0, 0])
  const result = secondary.chain([p, other], [], zero, 1, 1, pair)
  assert.deepEqual(
    result.points.map((x) => x.position[0]),
    [-0.5, 0.5],
  )
  assert.deepEqual(
    result.points.map((x) => x.velocity[0]),
    [-4, 4],
  )
  assert.deepEqual(
    result.hits.map((h) => h.key),
    ['hands'],
  )
  assert.throws(() => secondary.chain([p, other], [], zero, 1, 1, { ...pair, budget: 0 }), /stepBudget/)
  const adjacent = secondary.chain(
    [point(zero), point(y)],
    [{ i: 0, j: 1, rest: 1, compliance: 0 }],
    zero,
    1,
    1,
    { ...pair, budget: 0 },
  )
  assert.equal(adjacent.hits.length, 0)
})
test('N | plane contact projects penetration and applies bounded Coulomb friction after position correction', () => {
  const set: ContactSet = {
    budget: 1,
    rules: [{ key: 'floor', kind: 'plane', i: 0, normal: y, offset: 0, thickness: 0.25, friction: 0.5 }],
  }
  const result = secondary.chain([point(y, [2, -2, 0])], [], zero, 1, 1, set)
  assert.deepEqual(result.points[0].position, [2, 0.25, 0])
  assert.deepEqual(result.points[0].velocity, [1, 0, 0])
  assert.throws(() => secondary.chain([point(zero, zero, 0)], [], zero, 1, 1, set), /infeasible/)
})
const link = {
  axis: [0, 0, 1] as Vec3,
  center: [0.5, 0, 0] as Vec3,
  tip: [1, 0, 0] as Vec3,
  mass: 1,
  inertia: [1, 1, 1 / 12] as Vec3,
  min: -Math.PI,
  max: Math.PI,
}
const model: Mechanism = {
  links: [
    { ...link, key: 'hip', parent: null },
    { ...link, key: 'knee', parent: 'hip' },
  ],
  drives: [
    { axis: 'hip', owner: 'passive' },
    { axis: 'knee', owner: 'motor' },
  ],
  root: zero,
  gravity: zero,
  state: { hip: { angle: 0, rate: 0 }, knee: { angle: 0, rate: 0 } },
  goals: { knee: { angle: 1, rate: 0, kp: 2, kd: 1, ki: 1, limit: 1 } },
}
test('N | coupled two-link dynamics match the inverse of the analytical mass matrix and catch conflicting drives', () => {
  // For two straight unit rods M = [[8/3,5/6],[5/6,1/3]], det = 7/36.
  const next = controller.step(model, 1 / 60)
  near(next.acceleration.hip, -30 / 7)
  near(next.acceleration.knee, 96 / 7)
  near(next.commands.knee.torque, 1)
  near(next.commands.knee.integral, 0)
  assert.deepEqual(next.links[0].tip, next.links[1].origin)
  const pose = controller.step(
    { ...model, drives: [{ axis: 'hip', owner: 'pose' }, model.drives[1]] },
    1 / 60,
  )
  near(pose.acceleration.knee, 3)
  assert.equal(pose.state.hip.angle, 0)
  const gravity = controller.step(
    {
      ...model,
      gravity: [0, -1, 0],
      goals: {},
      drives: model.drives.map((d) => ({ ...d, owner: 'passive' })),
    },
    1 / 60,
  )
  near(gravity.acceleration.hip, -9 / 7)
  near(gravity.acceleration.knee, 12 / 7)
  assert.throws(
    () => controller.step({ ...model, drives: [...model.drives, model.drives[0]] }, 1 / 60),
    /ownership/,
  )
  assert.throws(() => controller.step({ ...model, goals: {} }, 1 / 60), /ownership/)
  assert.throws(() => controller.step(model, 1 / 60, 5), /stepBudget/)
  assert.equal(model.state.hip.angle, 0)
})
test('N | handoff fires once on each ownership edge and a loss of support cancels rising', () => {
  let state: Recovery = { phase: 'game', stableTicks: 0, generation: 4 }
  const input = {
    velocity: y,
    angularVelocity: zero,
    engage: true,
    supported: true,
    fallen: false,
    upright: true,
    dynamicMargin: 0.2,
  }
  const log: string[] = []
  function tick(expected: Recovery['phase'], extra: Partial<typeof input> = {}) {
    const next = controller.recovery(state, { ...input, ...extra }, 2)
    assert.equal(next.state.phase, expected)
    if (next.handoff) {
      assert.deepEqual(next.handoff.velocity, y)
      log.push(next.handoff.owner)
    }
    state = next.state
  }
  tick('tracking')
  tick('fallen', { fallen: true })
  for (let i = 0; i < 2; i++) {
    tick('supported')
    tick('supported')
    tick('rising')
    if (!i) tick('fallen', { dynamicMargin: -0.01 })
  }
  tick('rising')
  tick('game')
  tick('game', { engage: false })
  assert.deepEqual(log, ['physics', 'game'])
  assert.equal(state.generation, 6)
})

import { motionDatabase, motionFeature, motionSearch } from '@everlight/motion-search'
import { transform } from 'everlight-engine/spatial'
test('M | bounded kd-tree results match exhaustive costs with contact filters, continuity and ties', () => {
  const stats = { revision: 'run:1', mean: [0, 1, 2], scale: [1, 2, 1], weights: [1, 4, 0] }
  const rows = Array.from({ length: 1024 }, (_, i) => ({
    id: 'run:' + i,
    vector: [(i * 31) % 101, (i * 17) % 59, i % 10],
    contacts: i % 2 ? ['L'] : ['R'],
    tags: i % 3 ? [] : ['blocked'],
  }))
  const tree = motionDatabase.index(stats, rows, 'kd-tree'),
    brute = motionDatabase.index(stats, [...rows].reverse())
  for (let i = 0; i < 16; i++) {
    const q = {
      revision: 'run:1',
      vector: [i, i * 3, 0],
      required: i % 2 ? ['L'] : [],
      forbiddenTags: ['blocked'],
      current: 'run:17',
      switchCost: 12,
    }
    const reference = motionSearch.rank(brute, q).slice(0, 4)
    const result = motionSearch.search(tree, q, 4)
    assert.equal(result.exact, true)
    assert.deepEqual(result.hits, reference)
    assert.deepEqual(motionSearch.nearest(tree, q, 4), reference)
    const approx = motionSearch.search(tree, q, 4, 2)
    assert.equal(approx.visited, 2)
    assert.equal(approx.exact, false)
  }
  const root = transform.translation([3, 0, 0])
  assert.deepEqual(
    motionFeature.pose(['foot'], { root, foot: transform.translation([4, 0, 0]) }, 'root'),
    [1, 0, 0, 1, 0, 0, 0, 1, 0],
  )
  assert.deepEqual(motionFeature.trajectory([[5, 0, 0]], root), [2, 0, 0])
})
