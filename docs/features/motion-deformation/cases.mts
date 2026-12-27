// Numeric design checks. Nothing here implements or registers a production motion package.
import assert from 'node:assert/strict'
import test from 'node:test'
import { Quaternion, Vector3 } from 'three'
import { z } from 'zod'
import * as a from '../../../packages/engine/src/animation/index.ts'
import {
  defineFeature,
  library,
  partial,
  pipe,
  seconds,
} from '../../../packages/engine/src/composition/index.ts'
import {
  axis,
  lattice,
  sampleField,
  scalarField,
  space,
} from '../../../packages/engine/src/field/index.ts'
import {
  collection,
  compile,
  execute,
  inputs,
  math,
} from '../../../packages/engine/src/operation/index.ts'
import { quantity } from '../../../packages/engine/src/units/index.ts'
import { value } from '../../../tests/support/operation.ts'

const near = (a: number, b: number) => assert.ok(Math.abs(a - b) <= 1e-9, JSON.stringify([a, b]))

test('D1 | sample the actual ground field, then reuse one skeleton at three locations', () => {
  const ground = space('Ground', 'm')
  const wind = scalarField(lattice(ground, axis(0, 2, 2), axis(0, 1, 2)), 'm/s', [0, 10, 0, 10])
  const schema = { x: z.number().min(0).max(2) }
  const speed = sampleField(wind, { space: ground, x: inputs(schema).x, z: 0 })
  const plan = value(compile(math.blend(0, 90, math.divide(speed, 10)), { inputs: schema }))
  const trunk = a.skeleton(space('Tree', 'm'), a.joint('Root', null))
  const bend = a.joint('Bend', 'Root', a.turn('z', a.drive('bend', 'deg')))
  const tree = a.compileSkeleton(
    a.skeleton(trunk, bend, a.joint('Leaf', 'Bend', a.offset('m', 1, 0, 0))),
  )
  for (const x of [2, 0, 1, 2]) {
    const degrees = value(execute(plan, { inputs: { x } }))
    near(degrees, 45 * x)
    const [px, py] = value(tree.read({ bend: quantity('deg', degrees) })).joints.Leaf.position
    near(px, [1, Math.SQRT1_2, 0][x])
    near(py, [0, Math.SQRT1_2, 1][x])
    near(0.5 + 0.5 * px, [1, (1 + Math.SQRT1_2) / 2, 0.5][x])
  }
})

test('D2 | eight generated legs, alternating stance and moving support', () => {
  const leg = defineFeature(z.strictObject({ leg: z.int().min(0).max(7) }), ({ leg }) =>
    Array.from({ length: 4 }, (_, j) =>
      a.joint(
        'Leg' + leg + 'J' + j,
        j ? 'Leg' + leg + 'J' + (j - 1) : 'Spine' + Math.floor(leg / 2),
        a.offset('m', leg % 2 ? 0.2 : -0.2, 0, 0),
      ),
    ),
  )
  const kit = library({ 'leg@1': leg })
  const compose = Array.from({ length: 8 }, (_, leg) => ({ use: 'leg@1', options: { leg } }))
  const spine = Array.from({ length: 6 }, (_, j) =>
    a.joint('Spine' + j, j ? 'Spine' + (j - 1) : null, a.offset('m', 0, 0, 0.1)),
  )
  const build = (reverse: boolean) =>
    a.compileSkeleton(
      a.skeleton(
        space('Spider', 'm'),
        spine,
        kit.expand({ version: 1, compose: reverse ? [...compose].reverse() : compose }),
      ),
    )
  const [front, back] = [build(false), build(true)]
  assert.equal(front.order.length, 38)
  const left = value(front.read({})).joints
  const right = value(back.read({})).joints
  for (const key of front.order) assert.deepEqual(left[key], right[key])
  const groupA = [0, 3, 4, 7]
  const stance = (tick: number) =>
    compose.map((c) => c.options.leg).filter((i) => (tick + (groupA.includes(i) ? 0 : 30)) % 60 < 30)
  assert.deepEqual(stance(0), groupA)
  assert.deepEqual(stance(29), groupA)
  assert.deepEqual(stance(30), [1, 2, 5, 6])
  assert.deepEqual(stance(60), groupA)
  const local = 1.25 - 1
  const onPlatform = 1.2 + local
  near(onPlatform, 1.45)
  near(onPlatform - 1.2 - local, 0)
  near(Math.abs(1.25 - 1.2 - local), 0.2)
})

test('D3 | contact-filtered search, deterministic tie, continuous time and two skin methods', () => {
  const rows = [
    { id: 'C', allowed: false, pose: 0, path: 0 },
    { id: 'B', allowed: true, pose: 1, path: 0 },
    { id: 'A', allowed: true, pose: 0, path: 0.5 },
  ]
  const choose = (input: typeof rows) =>
    input
      .filter((r) => r.allowed)
      .map((r) => ({ id: r.id, cost: r.pose ** 2 + 4 * r.path ** 2 }))
      .sort((a, b) => a.cost - b.cost || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))[0]
  assert.deepEqual(choose(rows), { id: 'A', cost: 1 })
  assert.deepEqual(choose([...rows].reverse()), choose(rows))
  assert.equal(choose(rows.slice(0, 1)), undefined)
  const key = (t: number, d: number) => a.keyframe(seconds(t), quantity('deg', d))
  const walk = a.compileTrack(a.track('deg', key(0, 0), key(1, 20)))
  const sample = (t: number) => value(walk.read(t)).value
  const toRadians = partial((factor: number, x: number) => factor * x, Math.PI / 180)
  near(pipe(0.5, sample, toRadians), Math.PI / 18)
  // Zero translation, two equal weights, rotations 0 and 90 degrees. DQ reduces to normalizing q0 + q1.
  const q = new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), Math.PI / 2)
  const point = new Vector3(1, 0, 0)
  const lbs = point.clone().lerp(point.clone().applyQuaternion(q), 0.5)
  const dq = point.clone().applyQuaternion(new Quaternion(q.x, q.y, q.z, q.w + 1).normalize())
  near(lbs.length(), Math.SQRT1_2)
  near(dq.x, Math.SQRT1_2)
  near(dq.y, Math.SQRT1_2)
  near(dq.length(), 1)
})

test('D4 | distribution with locked influence and infeasible shared targets', () => {
  const schema = { scores: z.array(z.number().nonnegative()) }
  const sum = value(
    compile(
      collection.sum(inputs(schema).scores, (x) => x),
      { inputs: schema },
    ),
  )
  const scores = [2, 1]
  const total = value(execute(sum, { inputs: { scores } }))
  assert.deepEqual([0.25, ...scores.map((v) => (0.75 * v) / total)], [0.25, 0.5, 0.25])
  const energy = (x: number) => x * x + 3 * (x - 1) ** 2
  near(energy(0.75), 0.75)
  for (const x of [0, 0.74, 0.76, 1]) assert.ok(energy(x) > energy(0.75))
  assert.ok(1 > 2 * 0.001) // no intersection of the two hard intervals
})

test('D5 | compliant link, fixed substep and bounded motor', () => {
  const dt = 1 / 60
  const alpha = 1 / 3600 / (dt * dt)
  let x = 1.2,
    lambda = 0
  for (let i = 0; i < 2; i++) {
    const d = (-(x - 1) - alpha * lambda) / (1 + alpha)
    x += d
    lambda += d
    near(x, 1.1)
    near(lambda, -0.1)
  }
  const torque = (e: number, rate: number) => Math.min(3, Math.max(-3, 10 * e + 2 * rate))
  near(torque(0.5, -0.5), 3)
  near(torque(0, 0), 0)
})

test('D6 | contact ownership and restoration use independent immutable input keys', () => {
  type Grip = { holder: string; revision: number }
  const propose = (g: Grip, revision: number, take: boolean, give: boolean): Grip =>
    take && give && revision === g.revision ? { holder: 'B', revision: revision + 1 } : g
  const initial = Object.freeze({ holder: 'A', revision: 7 })
  assert.equal(propose(initial, 7, false, true), initial)
  const next = propose(initial, 7, true, true)
  assert.deepEqual(next, { holder: 'B', revision: 8 })
  assert.equal(propose(next, 7, true, true), next)
  assert.equal(initial.holder, 'A')
})
