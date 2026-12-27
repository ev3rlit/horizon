import { seconds } from 'everlight-engine/composition'
import test from 'node:test'
import assert from 'node:assert/strict'
import { frame, quat, transform as t, type Vec3 } from 'everlight-engine/spatial'
import { constraint as c } from 'everlight-engine/constraints'
import { solver as s } from 'everlight-engine/solver'
import * as a from 'everlight-engine/animation'
import { quantity } from 'everlight-engine/units'
import { curve } from 'everlight-engine/curves'
import { joint, skeleton as sk } from '@everlight/articulation'
import { pose } from '@everlight/pose'
import { kinematics as k } from '@everlight/kinematics'
import { rig } from '@everlight/rigging'
const x: Vec3 = [1, 0, 0],
  z: Vec3 = [0, 0, 1],
  o: Vec3 = [0, 0, 0]
const close = (a: number, b: number, eps = 1e-8) =>
  assert.ok(Math.abs(a - b) < eps, JSON.stringify({ a, b, eps }))
function near(a: readonly number[], b: readonly number[], eps = 1e-8) {
  assert.equal(a.length, b.length)
  a.forEach((n, i) => close(n, b[i], eps))
}
const q = quat.fromAxisAngle(z, Math.PI / 2)
const arm = sk.define('Body', [
  sk.joint('wrist', 'elbow', { translation: x }),
  sk.joint('upper', null),
  sk.joint('elbow', 'upper', { translation: x }),
])
const base = pose.rest(arm),
  keys = ['upper', 'elbow', 'wrist']
test('H | frames, inverse transpose, reflected affine, unit quaternions and shear', () => {
  const m = t.compose(t.translation(x), t.rotation(q))
  near(t.applyPoint(m, x), [1, 1, 0])
  near(t.applyVector(m, x), [0, 1, 0])
  near(t.applyNormal(t.scale([2, 1, 1]), [1, 1, 0]), [1 / Math.sqrt(5), 2 / Math.sqrt(5), 0])
  assert.equal(t.decompose(t.scale([-1, 1, 1])).reflection, 0)
  near(t.compose(t.inverse(m), m), t.identity())
  const a = { id: 'A', unit: 'm', basis: 'xyz', role: 'model', originRevision: 1 } as const
  assert.throws(
    () => frame.compose(frame.map(a, a, m), frame.map(a, { ...a, originRevision: 2 }, m)),
    /frameMismatch/,
  )
  assert.throws(() => quat.fromAxisAngle(o, 0), /zeroAxis/)
  assert.throws(() => t.inverse(t.scale([1, 0, 1])), /singular/)
  assert.throws(
    () => t.local(t.compose(t.scale([2, 1, 1]), t.rotation(quat.fromAxisAngle(z, Math.PI / 4)))),
    /shear/,
  )
  near(quat.slerp(quat.identity(), [-1, 0, 0, 0], 0.5), [Math.SQRT1_2, 0, 0, Math.SQRT1_2])
  near(quat.exp(quat.log(q)), q)
})
test('H | 38 stable spider keys, scoped attachment, inherited rest editing and graph errors', () => {
  const spine = Array.from({ length: 6 }, (_, i) => sk.joint('S' + i, i ? 'S' + (i - 1) : null))
  const legs = Array.from({ length: 8 }, (_, i) =>
    Array.from({ length: 4 }, (_, j) =>
      sk.joint('L' + i + j, j ? 'L' + i + (j - 1) : 'S' + Math.floor(i / 2), { translation: x }),
    ),
  ).flat()
  const spider = sk.define('Spider', [...spine, ...legs])
  assert.equal(spider.keys.length, 38)
  assert.deepEqual(sk.define('Spider', [...legs, ...spine].reverse()), spider)
  assert.deepEqual(joint.path('wrist', 'upper', arm), [...keys].reverse())
  const paired = sk.attach('upper', arm, sk.attach('upper', arm, arm, 'L/'), 'R/')
  assert.equal(paired.keys.length, 9)
  near(
    pose.at('wrist', pose.forward(pose.rest(sk.reparent('wrist', 'upper', 'resolved', arm)))),
    t.translation([2, 0, 0]),
  )
  assert.throws(() => sk.reparent('upper', 'wrist', 'local', arm), /cycle/)
  assert.throws(() => sk.virtualJoint('wrist', 'upper', {}, arm), /duplicate/)
})
test('B | sparse sample, exact FLOAT and STEP boundaries, random access and legacy channels', () => {
  const first = Math.fround(1 / 30)
  const clip = {
    skeleton: arm,
    tracks: [
      {
        key: 'upper',
        component: 'rotation',
        times: [0, 1],
        values: [quat.identity(), q],
        interpolation: 'LINEAR',
      },
      {
        key: 'wrist',
        component: 'translation',
        times: [first, 0.25],
        values: [x, o],
        interpolation: 'STEP',
      },
    ],
  } as const
  for (const at of [0, 1, 0.5]) {
    const sample = pose.sample(clip, at)
    const current = pose.fill(sample, base)
    near(t.applyPoint(pose.at('elbow', pose.forward(current)), o), [
      Math.cos((at * Math.PI) / 2),
      Math.sin((at * Math.PI) / 2),
      0,
    ])
    assert.equal(Object.hasOwn(sample.locals.upper, 'translation'), false)
  }
  near(pose.sample(clip, 0.25 - 1e-8).locals.wrist.translation!, x)
  near(pose.sample(clip, 0.25).locals.wrist.translation!, o)
  const source = a.skeleton(
    a.space('Body', 'm'),
    a.joint('upper', null, a.turn('z', a.drive('bend', 'deg'))),
    a.joint('elbow', 'upper', a.offset('m', 1, 0, 0)),
  )
  const legacy = a.compileSkeleton(source),
    channels = { bend: quantity('deg', 45) },
    expected = legacy.read(channels)
  assert.ok(expected.ok)
  near(
    t.applyPoint(pose.at('elbow', pose.forward(pose.drive(channels, source))), o),
    expected.value.joints.elbow.position,
  )
})
test('B | mask, ordered local deltas, nonuniform scale ratios and signed rotation', () => {
  const patch = pose.patchOf(arm, { elbow: { rotation: q } })
  const changed = pose.layer({ elbow: 0.5 }, patch, 1, base)
  near(pose.get('elbow', changed).translation, x)
  near(quat.rotateVector(pose.get('elbow', changed).rotation, x), [Math.SQRT1_2, Math.SQRT1_2, 0])
  const a = pose.set(
    'upper',
    { translation: o, scale: [1, 2, 4], rotation: quat.fromAxisAngle(x, Math.PI / 2) },
    base,
  )
  const b = pose.set(
    'upper',
    { translation: o, scale: [2, 1, 8], rotation: quat.multiply(a.locals.upper.rotation, q) },
    base,
  )
  const d = pose.delta(a, b)
  near(pose.add(d, 0.5, a).locals.upper.scale, [1.5, 1.5, 6])
  near(quat.rotateVector(pose.add(d, 1, a).locals.upper.rotation, x), z)
  near(pose.subtract(d, b).locals.upper.rotation, a.locals.upper.rotation)
  near(pose.toLocal(pose.forward(b)).locals.upper.scale, [2, 1, 8])
  near(quat.slerp(q, [0, 0, -q[2], -q[3]], 0.5), q)
  assert.throws(
    () => pose.delta(a, pose.set('upper', { ...a.locals.upper, scale: [0, 1, 1] }, a)),
    /deltaScale/,
  )
  assert.throws(() => pose.layer({ unknown: 0 }, patch, 0, base), /joint/)
})
test('I | space switch, typed external control and limited ports', () => {
  const h = t.translation([3, 0, 0]),
    b = t.translation([2, 0, 0]),
    result = rig.switchSpace(b, h, rig.control('hand', t.identity(), h))
  near(t.applyPoint(result.local, o), x)
  near(t.compose(result.frame, result.local), h)
  const channel = rig.channel(rig.parameter('bend', [0, 1], 'ratio'), 'tick')
  const target = { key: 'elbow', axis: z, component: 'rotation' } as const
  const d = rig.map(
    channel,
    curve.linear({ x: 0, y: 0 }, { x: 1, y: Math.PI / 2 }, 'ratio', 'rad'),
    target,
  )
  const spec = rig.define(arm, { channels: [channel], drivers: [d], ports: ['bend'] })
  near(
    rig.evaluate({ bend: { value: 1, unit: 'ratio', clock: 'tick' } }, base, spec).value.locals.elbow
      .rotation,
    q,
  )
  assert.throws(() => rig.bind(target, d, spec), /duplicateOwner/)
  assert.throws(() => rig.drive({ other: { value: 1, unit: 'ratio', clock: 'tick' } }, spec), /private/)
})
test('I | analytical, CCD and FABRIK solve and return composable local poses', () => {
  const goal: Vec3 = [1, 1, 0]
  const p = s.initial(base, k.chain(keys, [c.hard(c.position('touch', 'wrist', goal))]))
  for (const method of [s.analytical(), s.ccd(), s.fabrik([1, 1], [0])]) {
    const result = s.solve(method, p)
    assert.equal(result.status, 'converged')
    assert.equal(result.publishable, true)
    near(t.applyPoint(pose.at('wrist', pose.forward(result.value)), o), goal, 1e-6)
    assert.throws(
      () =>
        k.validateContact(
          'wrist',
          goal,
          0.001,
          pose.set('upper', { ...base.locals.upper, rotation: quat.fromAxisAngle(x, 1) }, result.value),
        ),
      /staleContact/,
    )
  }
  const clamped = k.reach(keys, [4, 0, 0], z, 'clamp', base)
  close(clamped.residual, 2)
  near(clamped.actual, [2, 0, 0])
  assert.throws(() => k.reach(keys, [4, 0, 0], z, 'reject', base), /unreachable/)
  assert.throws(
    () =>
      k.reach(
        keys,
        goal,
        z,
        'reject',
        pose.set('upper', { ...base.locals.upper, scale: [1, 2, 1] }, base),
      ),
    /nonRigid/,
  )
})
test('I | one shared degree, D4, conflict proof, warm-start revisions and iteration budget', () => {
  const v = s.variable('hip', 'tx', { frame: 'upper' })
  const rules = [c.position('a', 'upper', o), c.weight(3, c.position('b', 'wrist', [3, 0, 0]))]
  const p = s.initial(base, k.fullBody([v], rules))
  const r = s.solve(s.leastSquares(), p)
  close(r.value.locals.upper.translation[0], 0.75)
  close(r.cost, 0.75)
  assert.equal(r.status, 'converged')
  assert.throws(() => k.fullBody([v, { ...v, key: 'other' }], rules), /duplicateOwner/)
  assert.throws(() => s.solve(s.ccd(), p), /unsupportedMethod/)
  assert.throws(() => s.warmStart({ ...r.stateNext, revision: 'stale' }, p), /warmStart/)
  const hard = [0, 1].map((x, i) => c.hard(c.tolerance(0.001, c.scalar('a' + i, 'hip', x))))
  const impossible = s.solve(s.leastSquares(), s.define('body', { variables: [v], rules: hard }))
  assert.equal(impossible.status, 'infeasible')
  assert.equal(impossible.publishable, false)
  const exhausted = s.solve(
    s.jacobian(0.01),
    s.define('body', { variables: [v], rules: [c.hard(c.scalar('far', 'hip', 100))] }),
  )
  assert.equal(exhausted.iterations, 32)
  assert.equal(exhausted.status, 'exhausted')
  assert.equal(exhausted.publishable, false)
})
test('N | direct PBD and XPBD preserve the pin, compliant multiplier and contradictions', () => {
  const a = { position: o, inverseMass: 0 },
    b = { position: [1.2, 0, 0] as Vec3, inverseMass: 1 }
  const rules = [c.distance('edge', 'a', 'b', 1)]
  const problem = s.particles('Body', { a, b }, rules)
  const xpbd = s.solve(s.iterations(2, s.xpbd(1 / 60, 1 / 3600)), problem)
  assert.equal(xpbd.status, 'converged')
  near(xpbd.value.a.position, o)
  near(xpbd.value.b.position, [1.1, 0, 0])
  close(xpbd.multipliers!.edge, -0.1)
  near(s.solve(s.pbd(2), problem).value.b.position, x)
  assert.equal(
    s.solve(s.pbd(2), s.particles('Body', { a, b: { ...b, inverseMass: 0 } }, rules)).status,
    'infeasible',
  )
  assert.throws(() => s.solve(s.jacobian(), problem), /unsupportedMethod/)
})
test('I | independent axes survive lower priority, including conflicting high-weight soft targets', () => {
  const variables = [s.variable('x', 'scalar'), s.variable('y', 'scalar')]
  const rules = [
    c.priority(1, c.scalar('primary', 'x', 2)),
    c.priority(2, c.weight(100, c.scalar('weak', 'x', -1))),
    c.priority(2, c.scalar('other', 'y', 3)),
  ]
  const output = s.solve(s.leastSquares(), s.define('Body', { variables, rules }))
  close(output.value.x, 2)
  close(output.value.y, 3)
  assert.equal(output.status, 'converged')
  const forced = s.solve(
    s.leastSquares(),
    s.define('Body', { variables, rules: [c.hard(c.scalar('pin', 'x', 0)), ...rules] }),
  )
  close(forced.value.x, 0)
  close(forced.value.y, 3)
  assert.equal(forced.publishable, true)
})
test('H/I | resampling and arc-length spline retain endpoints and report unsupported branches', () => {
  const resampled = sk.resample(keys, 5, arm)
  close(resampled.arcLength, 2)
  close(resampled.lengthError, 0)
  assert.equal(resampled.skeleton.keys.length, 5)
  near(t.applyPoint(pose.at('wrist', pose.forward(pose.rest(resampled.skeleton))), o), [2, 0, 0])
  assert.throws(() => sk.resample(keys, 4, sk.role('elbow', 'socket', arm)), /orphan/)
  const p = k.spline(keys, [o, x, [1, 1, 0]], z, base)
  const solved = s.solve(s.jacobian(), p)
  assert.equal(solved.status, 'converged')
  near(t.applyPoint(pose.at('wrist', pose.forward(solved.value)), o), [1, 1, 0])
  assert.throws(() => k.spline(keys, [o, x, o], z, base), /spline/)
})
test('I | spatial conditions measure signed bend, hinge, symmetry and support violations', () => {
  const frames = {
    root: t.identity(),
    rotated: t.rotation(q),
    east: t.translation(x),
    west: t.translation([-1, 0, 0]),
    up: t.translation([0, 1, 0]),
    down: t.translation([0, -1, 0]),
    outside: t.translation([2, 0, 0]),
  }
  const measure = (r: ReturnType<typeof c.position>) => c.residual({ values: {}, frames }, r).raw
  for (const r of c.hinge('h', 'root', 'rotated', z, [0, Math.PI / 4]).slice(0, 2)) close(measure(r), 0)
  close(measure(c.hinge('h', 'root', 'rotated', z, [0, Math.PI / 4])[2]), Math.PI / 4)
  for (const r of c.symmetry('mirror', [['east', 'west']], { normal: x, offset: 0 }))
    close(measure(r), 0)
  close(measure(c.bend('flat', ['root', 'east', 'up', 'down'], 0)), 0)
  close(
    measure(
      c.balance(
        'balance',
        'outside',
        [
          [-1, 0, -1],
          [1, 0, -1],
          [1, 0, 1],
          [-1, 0, 1],
        ],
        0,
      ),
    ),
    1,
  )
  assert.throws(() => c.balance('balance', 'root', [x, o], 0), /support/)
})
test('I | rig recipes retain source, turn in pivot order and preserve solved keys when baked', () => {
  const phase = rig.channel(rig.parameter('phase', [0, 1], 'ratio'), 'tick')
  const spec = rig.define(arm, { channels: [phase], ports: ['phase'] })
  const roll = rig.footRoll(
    phase,
    keys.map((key) => ({ key, axis: z, radians: 1 })),
    spec,
  )
  const l = rig.evaluate({ phase: { value: 0.5, unit: 'ratio', clock: 'tick' } }, base, roll).value
  near(l.locals.upper.rotation, quat.fromAxisAngle(z, 1))
  near(l.locals.elbow.rotation, quat.fromAxisAngle(z, 0.5))
  near(l.locals.wrist.rotation, quat.identity())
  assert.equal(spec.drivers.length, 0)
  const baked = rig.bake(
    [
      { time: 1, value: base },
      { time: 2, value: l },
    ],
    [1, 2],
    roll,
  )
  assert.deepEqual(
    baked.frames.map((x) => x.time),
    [0, 1],
  )
})
test('B | v1 clip readInto and the local adapter agree out of order before a new IK pass', () => {
  const legacy = a.skeleton(
    a.space('Body', 'm'),
    a.joint('upper', null, a.turn('z', a.drive('bend', 'deg'))),
    a.joint('elbow', 'upper', a.offset('m', 1, 0, 0)),
    a.joint('wrist', 'elbow', a.offset('m', 1, 0, 0)),
  )
  const clip = a.clip(
    a.channel(
      'bend',
      a.track(
        'deg',
        a.keyframe(seconds(0), quantity('deg', 0)),
        a.keyframe(seconds(1), quantity('deg', 90)),
      ),
    ),
  )
  const rig = a.rig(legacy, clip),
    v1 = a.compileRig(rig),
    adapter = pose.fromRig(rig),
    buffer = v1.createBuffer()
  for (const time of [0, 1, 0.5, 0.5]) {
    assert.equal(v1.readInto(buffer, time).ok, true)
    const { value } = adapter.read(time),
      g = pose.forward(value)
    for (const [i, key] of buffer.order.entries()) {
      near(t.applyPoint(pose.at(key, g), o), Array.from(buffer.positions.slice(3 * i, 3 * i + 3)))
    }
    const solved = pose.reach(keys, [1, 1, 0], 'reject', value, z)
    near(t.applyPoint(pose.at('wrist', pose.forward(solved)), o), [1, 1, 0])
  }
})
test('P | lower detail retains sockets, required outputs, all ancestors and reversible row lookup', () => {
  const assembled = sk.role(
    'antenna',
    'decorative',
    sk.socket(
      'wrist',
      { translation: x },
      sk.define('Body', [
        ...arm.joints,
        sk.joint('antenna', 'upper'),
        sk.joint('root', null),
        sk.joint('guide', 'root'),
      ]),
    ),
  )
  const reduced = sk.reduce(['upper'], assembled, ['guide'])
  assert.deepEqual(new Set(reduced.skeleton.keys), new Set([...keys, 'root', 'guide']))
  assert.deepEqual(reduced.loss, {
    removed: ['antenna'],
    roles: [{ key: 'antenna', role: 'decorative' }],
  })
  assert.equal(reduced.map.antenna, null)
  assert.equal(reduced.oldToNew[assembled.rows.antenna], null)
  for (const key of reduced.skeleton.keys) {
    const i = assembled.rows[key],
      j = reduced.skeleton.rows[key]
    assert.equal(reduced.map[key], key)
    assert.equal(reduced.oldToNew[i], j)
    assert.equal(reduced.newToOld[j], i)
    near(
      pose.at(key, pose.forward(pose.rest(reduced.skeleton))),
      pose.at(key, pose.forward(pose.rest(assembled))),
    )
  }
  assert.throws(() => sk.reduce(['upper'], assembled, ['missing']), /joint/)
  assert.throws(() => sk.reduce([], arm), /emptyReduction/)
})
test('I | method compatibility precedes a zero-residual early exit and caches bind the rest revision', () => {
  const p = s.initial(base, k.chain(keys, [c.position('ready', 'wrist', [2, 0, 0])]))
  assert.throws(() => s.solve(s.ccd(['upper']), p), /order/)
  assert.throws(() => s.solve(s.fabrik([1, 1], [1]), p), /pins/)
  assert.throws(() => s.solve(s.leastSquares(), p), /unsupportedMethod/)
  const v = s.variable('hip', 'tx', { frame: 'upper' })
  const problem = k.fullBody([v], [c.position('hand', 'wrist', [3, 0, 0])])
  const ready = s.initial(base, problem)
  const solved = s.solve(s.leastSquares(), ready)
  assert.equal(s.solve(s.leastSquares(), s.warmStart(solved.stateNext, ready)).iterations, 0)
  assert.throws(
    () => s.warmStart(solved.stateNext, s.initial(pose.rest(sk.scale(2, arm)), problem)),
    /warmStart/,
  )
})

test('N | particle projections preserve signed tetrahedron volume, hinges and fixed vertices', () => {
  const pin = (position: Vec3) => ({ position, inverseMass: 0 })
  const points = {
    a: pin(o),
    b: pin(x),
    c: pin([0, 1, 0]),
    d: { position: [0, 0, 2] as Vec3, inverseMass: 1 },
  }
  const keys = ['a', 'b', 'c', 'd'] as const
  const volume = c.hard(c.volume('cell', keys, 1 / 6))
  const result = s.solve(s.pbd(2), s.particles('tetrahedron', points, [volume]))
  assert.equal(result.status, 'converged')
  near(result.value.d.position, z)
  near(result.value.a.position, o)
  near(points.d.position, [0, 0, 2])
  const reversed = s.solve(
    s.pbd(2),
    s.particles('tetrahedron', points, [c.volume('flip', keys, -1 / 6)]),
  )
  near(reversed.value.d.position, [0, 0, -1])
  const blocked = s.solve(
    s.pbd(2),
    s.particles('tetrahedron', { ...points, d: pin(z) }, [c.volume('fixed', keys, 1)]),
  )
  assert.equal(blocked.status, 'infeasible')
  assert.deepEqual(blocked.conflicts, ['fixed'])
  const hinge = s.solve(s.pbd(8), s.particles('fold', points, [c.bend('fold', keys, 0)]))
  assert.equal(hinge.status, 'converged')
  close(hinge.residuals[0].raw, 0, 1e-6)
  near(hinge.value.c.position, [0, 1, 0])
  assert.throws(
    () => s.particles('bad', points, [c.volume('repeat', ['a', 'b', 'b', 'c'], 0)]),
    /particleRule/,
  )
})

test('N | unilateral contact keeps separation, compliant contact retains its multiplier, and point locks bind', () => {
  const point = { position: [-0.2, 0, 0] as Vec3, inverseMass: 1 }
  const surface = c.surface('floor', 'free', { normal: x, offset: 0 }, 0)
  const xpbd = s.solve(
    s.iterations(2, s.xpbd(1 / 60, 1 / 3600)),
    s.particles('contact', { free: point }, [surface]),
  )
  near(xpbd.value.free.position, [-0.1, 0, 0])
  close(xpbd.multipliers!.floor, 0.1)
  assert.equal(xpbd.status, 'converged')
  const above = s.solve(s.pbd(1), s.particles('contact', { free: { ...point, position: x } }, [surface]))
  near(above.value.free.position, x)
  const pair = { free: point, fixed: { position: o, inverseMass: 0 } }
  const separated = s.solve(
    s.pbd(2),
    s.particles('pair', pair, [c.collision('gap', 'fixed', 'free', 1)]),
  )
  near(separated.value.free.position, [-1, 0, 0])
  near(separated.value.fixed.position, o)
  const pinned = s.solve(s.pbd(1), s.particles('lock', pair, [c.position('lock', 'free', z)]))
  near(pinned.value.free.position, z)
  const slide = s.solve(s.pbd(1), s.particles('rail', pair, [c.axis('axis', 'free', z)]))
  near(slide.value.free.position, o)
  assert.throws(() => s.particles('invalid', pair, [c.rotation('rotate', 'free', q)]), /particleRule/)
})

test('I | collinear iterative reaches escape the straight pose and preserve a hard tip orientation', () => {
  const rules = [c.hard(c.rotation('level', 'wrist', q)), c.hard(c.position('grip', 'wrist', x))]
  const problem = s.initial(base, k.chain(keys, rules, [0, 1, 0]))
  for (const method of [s.ccd(), s.fabrik([1, 1], [0])]) {
    const result = s.solve(method, problem)
    assert.equal(result.status, 'converged')
    const g = pose.forward(result.value)
    near(t.applyPoint(g.globals.wrist, o), x)
    near(t.applyVector(g.globals.wrist, x), [0, 1, 0])
    assert.ok(t.applyPoint(g.globals.elbow, o)[1] > 0)
  }
})
test('I | one-link and interior-pinned reaches preserve the prefix and validate the reachable interval', () => {
  const target: Vec3 = [1, 1, 0]
  const rules = [c.hard(c.position('grip', 'wrist', target))]
  const short = s.initial(base, k.chain(keys.slice(1), rules))
  const pinned = s.initial(base, k.chain(keys, rules))
  const results = [s.solve(s.analytical('oneBone'), short), s.solve(s.fabrik([1, 1], [0, 1]), pinned)]
  for (const r of results) {
    assert.equal(r.status, 'converged')
    near(r.value.locals.upper.rotation, quat.identity())
    near(t.applyPoint(pose.forward(r.value).globals.wrist, o), target)
  }
  const impossible = s.initial(base, k.chain(keys, [c.position('grip', 'wrist', o)], z, 'reject'))
  assert.throws(() => s.solve(s.fabrik([1, 1], [0, 0]), impossible), /pins/)
  assert.throws(() => s.solve(s.analytical('oneBone'), pinned), /chain/)
})
test('I | a nonplanar spline closes position and orientation after transporting the up vector', () => {
  const points: Vec3[] = [o, x, [1, 1, 0], [0.5, 1, 0.5], o]
  const chain = points.map((_, i) => 'p' + i)
  const body = sk.define(
    'Rope',
    points.map((p, i) =>
      sk.joint(chain[i], i ? chain[i - 1] : null, {
        translation: i ? [Math.hypot(...p.map((v, j) => v - points[i - 1][j])), 0, 0] : o,
      }),
    ),
  )
  const solved = s.solve(s.jacobian(), k.spline(chain, points, z, pose.rest(body), { closed: true }))
  assert.equal(solved.status, 'converged')
  const g = pose.forward(solved.value)
  near(g.globals.p0, g.globals.p4)
  points.forEach((point, i) => near(t.applyPoint(g.globals[chain[i]], o), point))
})
