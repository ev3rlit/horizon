import test from 'node:test'
import assert from 'node:assert/strict'
import { curve } from 'everlight-engine/curves'
import { field } from 'everlight-engine/field'
import { time } from 'everlight-engine/time'
import { waveform } from 'everlight-engine/signals'
import { transform, type Vec3 } from 'everlight-engine/spatial'
import { clip, animation, motion } from '@everlight/motion'
import { trajectory } from '@everlight/trajectory'
import { balance, contact } from '@everlight/contact'
import { gait, locomotion } from '@everlight/locomotion'
import { motionDatabase, motionSearch } from '@everlight/motion-search'
import { dynamics, type Particle } from '@everlight/dynamics'
import { secondary } from '@everlight/secondary'
import { controller, ragdoll } from '@everlight/physical-control'
import { interaction } from '@everlight/motion-interaction'
import { motionGraph, motionField, motion as synthesis } from '@everlight/motion-synthesis'
import { policy } from '@everlight/motion-policy'

function near(a: number, b: number) {
  assert.ok(Math.abs(a - b) < 1e-9, JSON.stringify([a, b]))
}
test('J/P • sync physical seconds, inertial derivative, closed contacts and split boundaries', () => {
  const c = curve.keyframes([
    { x: 0, y: 0 },
    { x: 0.5, y: 0.5 },
    { x: 1, y: 1 },
  ])
  const lead = clip.define(1, { walk: c }, [
    { id: 'L', at: 0.2 },
    { id: 'R', at: 0.6 },
  ])
  const follow = clip.retime(lead, 2)
  near(animation.alignMarkers(0.3, lead, follow), 0.6)
  near(animation.inertialize(0.075, 0.15, 1).offset, 0.5)
  assert.deepEqual(animation.inertialize(0.15, 0.15, 1), { offset: 0, velocity: 0 })
  const reduced = clip.compress(lead, 0.1)
  assert.equal(reduced.channels.walk.keys.length, 2)
  assert.deepEqual(reduced.markers, lead.markers)
  const [a, b] = clip.split(lead, 0.6)
  assert.equal(clip.concat(a, b).markers.length, 2)
  near(clip.sample(clip.reverse(lead), 0.2).walk, 0.8)
  assert.throws(() => clip.define(1, { walk: c }, [lead.markers[0], lead.markers[0]]))
  assert.throws(() => animation.blendSpace2D([0, 1], [0, 0], [1, 1], [2, 2]))
  assert.deepEqual(
    animation.blendSpaceND(
      [
        [
          [0, 0, 0],
          [1, 0, 0],
          [0, 1, 0],
          [0, 0, 1],
        ],
      ],
      [0.25, 0.25, 0.25],
    ),
    { cell: 0, weights: [0.25, 0.25, 0.25, 0.25] },
  )
  assert.throws(() =>
    animation.blendSpaceND(
      [
        [
          [0, 0],
          [1, 1],
          [2, 2],
        ],
      ],
      [0, 1],
    ),
  )
  assert.throws(() =>
    clip.reduceKeys(
      clip.define(
        1,
        {
          x: curve.keyframes([
            { x: 0, y: 0 },
            { x: 0.5, y: 1 },
            { x: 1, y: 0 },
          ]),
        },
        [{ id: 'plant', at: 0.5 }],
      ),
      2,
    ),
  )
  assert.deepEqual(
    time.crossings(0, 2, [0, 0.5], 1).map((e) => e.at),
    [0.5, 1, 1.5, 2],
  )
  assert.deepEqual(
    time.crossings(2, 0, [0, 0.5], 1).map((e) => e.at),
    [1.5, 1, 0.5, 0],
  )
  assert.throws(() => time.crossings(0, 1, [0, 0], 1))
  const start = transform.translation([1, 0, 0]),
    end = transform.translation([4, 0, 0])
  assert.deepEqual(motion.applyRoot(start, motion.extractRoot(start, end)), end)
})
test('L • analytic trilinear derivatives, Hermite integrals, restored low-pass state', () => {
  const f = field.scalar({
    space: 'world',
    unit: 'm/s',
    origin: [0, 0, 0],
    step: [1, 1, 1],
    size: [2, 2, 2],
    values: [0, 1, 2, 3, -1, 0, 1, 2],
  })
  assert.deepEqual(field.gradient(f, [0.5, 0.5, 0.5]), [1, 2, -1])
  assert.throws(() => field.sample(f, [2, 0, 0]))
  const noise = field.noise(f, 17, 2)
  const adjacent = field.noise({ ...f, origin: [1, 0, 0] }, 17, 2)
  near(field.sample(noise, [1, 0.5, 0.5]), field.sample(adjacent, [1, 0.5, 0.5]))
  assert.throws(() => field.noise(f, 17, 0))
  assert.throws(() => field.scalar({ ...f, step: [1, 0, 1] }))
  const b = curve.bezier(0, 0, 1, 1)
  near(curve.integral(b, 0, 1), 0.5)
  near(curve.derivative(b, 0.5), 1.5)
  near(waveform.sine(1, 0.25), 1)
  const s = waveform.lowPass({ at: 0, input: 0, output: 0 }, 0.25, 1, 0.1)
  assert.deepEqual(
    waveform.lowPass(s, 0.5, 0, 0.1),
    waveform.lowPass(JSON.parse(JSON.stringify(s)), 0.5, 0, 0.1),
  )
  assert.throws(() => waveform.lowPass(s, 0.25, 0, 0.1))
})
test('M • alternating stance on a moving bridge, stale anchors, support and weighted search', () => {
  const limbs = Array.from({ length: 8 }, (_, i) =>
    gait.limb(String(i), [0, 3, 4, 7].includes(i) ? 0 : 0.5),
  )
  const spider = gait.define(1, limbs)
  assert.deepEqual(gait.stance(spider, 0), ['0', '3', '4', '7'])
  assert.deepEqual(gait.stance(spider, 0.5), ['1', '2', '5', '6'])
  const foot: Vec3 = [1.25, 0, 0]
  const p = { id: 'bridge', generation: 1, world: transform.translation([1, 0, 0]) }
  const next = { ...p, world: transform.translation([1.2, 0, 0]) }
  const feet = Object.fromEntries(limbs.map((l) => [l.key, foot]))
  const a = locomotion.step(spider, 0, p, feet)
  const b = locomotion.step(spider, 0.2, next, feet, a.locks)
  near(b.goals[0][0], 1.45)
  near(contact.slip(next, b.locks[0], b.goals[0]), 0)
  assert.throws(() => contact.project({ ...next, generation: 2 }, a.locks[0]))
  near(
    balance.margin(
      [
        [1, 1],
        [-1, 1],
        [1, -1],
        [-1, -1],
      ],
      [0.75, 0],
    ),
    0.25,
  )
  for (let n = 0; n <= 2; n++)
    assert.throws(() => contact.supportPolygon(Array.from({ length: n }, (_, i) => [i, i])))
  const path = trajectory.fromVelocity([0, 0, 0], [1, 2, 0], 2)
  assert.deepEqual(trajectory.sample(path, 0.5), [0.5, 1, 0])
  const rows = [
    { id: 'B', vector: [1, 0], contacts: ['L'] },
    { id: 'A', vector: [0, 0.5], contacts: ['L'] },
    { id: 'C', vector: [0, 0], contacts: [] },
  ]
  const stats = { revision: 'v1', mean: [0, 0], scale: [1, 1], weights: [1, 4] }
  const q = { revision: 'v1', required: ['L'], vector: [0, 0] }
  for (const row of [rows, [...rows].reverse()]) {
    const index = motionDatabase.index(stats, row)
    assert.deepEqual(motionSearch.nearest(index, q), { id: 'A', cost: 1 })
    assert.throws(() => motionSearch.nearest(index, { ...q, required: ['R'] }))
    assert.throws(() => motionSearch.nearest(index, { ...q, revision: 'v2' }))
  }
})
test('N • compliant distance uses a multiplier within each substep, motor units and recovery', () => {
  const a: Particle = { position: [0, 0, 0], velocity: [0, 0, 0], inverseMass: 0 }
  const b: Particle = { ...a, inverseMass: 1, position: [1.2, 0, 0] }
  const p = dynamics.distance(a, b, 1, 1 / 3600, 1 / 60)
  const q = dynamics.distance(p.a, p.b, 1, 1 / 3600, 1 / 60, p.lambda)
  near(q.b.position[0], 1.1)
  near(q.lambda, -0.1)
  const run = secondary.chain([a, b], [{ i: 0, j: 1, rest: 1, compliance: 1 / 3600 }], [0, 0, 0], 1 / 60)
  near(run.points[1].position[0], 1.1)
  assert.deepEqual(controller.pd(0.5, -0.5, 10, 2, 3), { torque: 3, saturation: 1 })
  assert.throws(() => dynamics.distance(a, { ...b, inverseMass: 0 }, 1, 0, 0.1))
  assert.throws(() => secondary.chain([a, b], [], [0, 0, 0], 0.1, 65))
  assert.throws(() => controller.track(dynamics.force([0, 0, 0]) as never, [1, 1, 1], [0, 0, 0], 0.1))
  assert.throws(() =>
    controller.recover(ragdoll.fromSkeleton({ keys: ['Arm'] }), [
      { axis: 'Arm.x', owner: 'motor' },
      { axis: 'Arm.x', owner: 'pose' },
    ]),
  )
})
test('S • joint grip commit, replay, duplicate reservation and replacement owner', () => {
  const A = { id: 'A', generation: 1 },
    B = { id: 'B', generation: 1 }
  const before = { anchor: 'box', holder: A, revision: 7 }
  const r = interaction.reserve(before, B, 12)
  assert.throws(() => interaction.reserve(before, B, 12, [r]))
  assert.equal(interaction.commit(before, r, [A, B], [A], 10).grip, before)
  assert.equal(interaction.commit(before, r, [A, { ...B, generation: 2 }], [A, B], 10).effects.length, 0)
  const { grip, effects } = interaction.commit(before, r, [A, B], [A, B], 10)
  assert.deepEqual(grip, { anchor: 'box', holder: B, revision: 8 })
  assert.equal(effects.length, 1)
  assert.deepEqual(interaction.commit(grip, r, [A, B], [A, B], 10), { grip, effects: [] })
})
test('T • bounded constrained routing, candidate rejection and phase-compatible interpolation', () => {
  const graph = motionGraph.build([
    { key: 'ab', from: 'A', to: 'B', cost: 1, duration: 1 },
    { key: 'bc', from: 'B', to: 'C', cost: 2, duration: 1 },
    { key: 'ac', from: 'A', to: 'C', cost: 4, duration: 1 },
  ])
  assert.equal(motionGraph.plan(graph, 'A', 'C', 2, 4).cost, 3)
  assert.equal(motionGraph.plan(graph, 'A', 'C', 2, 4, ['bc']).cost, 4)
  assert.throws(() => motionGraph.plan(graph, 'A', 'C', 2, 4, ['bc', 'ac']))
  assert.throws(() => motionGraph.plan(graph, 'A', 'C', 2, 1))
  const x = { key: 'x', phase: 0, feature: [0], velocity: 1, locks: ['R'] },
    y = { ...x, key: 'y', feature: [1], velocity: 3 }
  near(motionField.sample([0.5], motionField.fit([x, y])), 2)
  assert.throws(() => motionField.sample([0.5], [x, { ...y, locks: [] }]))
  assert.equal(
    synthesis.choose([
      { id: 'bad', cost: 0, violations: ['slip'] },
      { id: 'ok', cost: 1, violations: [] },
    ]).chosen.id,
    'ok',
  )
})
test('U • independent recurrent policy runs, saturation, stale completions, invalid providers', () => {
  const spec = policy.define({ revision: 'v1', inputs: 1, hidden: 1, limits: [[0, 1]], deadline: 2 })
  const net = policy.recurrent([[1]], [[0.5]], [[1]])
  const x = { world: 'one', entity: 'arm', generation: 1, tick: 0, values: [1] },
    y = { ...x, world: 'two', values: [0] }
  const [a, b] = policy.rollout(spec, net, [
    [x, { ...x, tick: 1, values: [0] }],
    [y, { ...y, tick: 1 }],
  ])
  assert.deepEqual(
    a.map((r) => r.controls[0]),
    [1, 0.5],
  )
  assert.deepEqual(
    b.map((r) => r.controls[0]),
    [0, 0],
  )
  assert.throws(() => policy.infer(spec, net, { ...x, values: [] }))
  assert.throws(() => policy.infer(spec, net, { ...y, tick: 1 }, a[0].next))
  assert.throws(() => policy.accept(spec, { ...x, generation: 2 }, a[0], 0))
  assert.throws(() => policy.accept(spec, x, a[0], 3))
  assert.equal(policy.fallback(spec, () => ({ action: [NaN], hidden: [1] }), x, [0.4]).kind, 'rule')
})
