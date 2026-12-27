import test from 'node:test'
import assert from 'node:assert/strict'
import { time, type DelayBuffer } from 'everlight-engine/time'
import { curve } from 'everlight-engine/curves'
import { field } from 'everlight-engine/field'
import { geometry } from 'everlight-engine/geometry'
import { transform, frame, quat } from 'everlight-engine/spatial'
import { animation, clip, motion, type WorldMetric } from '@everlight/motion'
import { trajectory } from '@everlight/trajectory'
import {
  body,
  x,
  y,
  z,
  zero,
  ones,
  quarter,
  turn,
  identity,
  tx,
  vector,
  near,
} from './motion-acceptance/rig-data.js'
test('B395–406 | rational tick ties, source age and a bounded delay resume without dropping samples', () => {
  const rate = { numerator: 30000, denominator: 1001 }
  for (const n of [-1001, -1, 0, 1, 1001])
    assert.equal(time.scale(rate, 8, n + 8), 8 + Math.round((n * 30000) / 1001))
  assert.throws(() => time.scale({ numerator: 2, denominator: 1 }, 0, Number.MAX_SAFE_INTEGER))
  assert.throws(() =>
    time.resample(
      [
        { at: 0, value: 1 },
        { at: 0, value: 2 },
      ],
      0,
      'linear',
    ),
  )
  assert.throws(() => time.resample([{ at: 0, value: 1 }], 1, 'linear'))
  let state: DelayBuffer | undefined
  for (const [at, value] of [
    [0, 4],
    [0.25, 1],
    [0.5, 6],
    [0.75, 2],
    [1, 1],
  ]) {
    const output = time.delay(0.5, 0, { sample: { at, value }, capacity: 2, state })
    assert.equal(output.value, [0, 0, 4, 1, 6][at * 4])
    assert.ok(output.state.pending.length <= 2)
    state = JSON.parse(JSON.stringify(output.state)) as DelayBuffer
  }
  const before = JSON.stringify(state)
  assert.throws(
    () => time.delay(0.5, 0, { sample: { at: 1.125, value: 7 }, capacity: 2, state }),
    /overflow/,
  )
  assert.equal(JSON.stringify(state), before)
  assert.throws(
    () => time.delay(0.5, 0, { sample: { at: 1.25, value: 7 }, capacity: 3, state }),
    /state/,
  )
})
test('B378–402 | cubic reversal, directional derivatives and nonmonotone time inversion', () => {
  const travel = curve.hermite(
    [
      { x: 0, y: 0, outSlope: 4 },
      { x: 1, y: 0, inSlope: -4 },
    ],
    's',
    's',
  )
  assert.deepEqual(
    time.remap(travel, 1, 0).spans.map((s) => s.end),
    [0.5, 0],
  )
  near(curve.invert(travel, 0.75, 0, 0.5), 0.25)
  near(curve.invert(travel, 0.75, 0.5, 1), 0.75)
  assert.throws(() => curve.invert(travel, 0.75, 0, 1))
  const flat = curve.keyframes(
    [
      { x: 0, y: 0 },
      { x: 1, y: 1 },
      { x: 2, y: 1 },
      { x: 3, y: 2 },
    ],
    's',
    'm',
  )
  assert.equal(motion.distanceMatch(1, { start: 0, end: 3, stop: 'last' }, flat), 2)
  assert.equal(motion.distanceMatch(1, { start: 0, end: 3, stop: 'first' }, flat), 1)
  assert.throws(() => motion.distanceMatch(1, { start: 0, end: 3 }, flat))
  const reversed = curve.reverse(travel)
  near(curve.derivative(reversed, 1, 'left'), -4)
  const combined = curve.blend(travel, reversed, 0.25)
  near(curve.sample(combined, 0.5), 1)
})
test('B431 | world-space FK measures a two-metre lever arm and enforces positional and contact budgets', () => {
  const channel = curve.keyframes(
    [
      { x: 0, y: 0 },
      { x: 0.5, y: 0.125 },
      { x: 1, y: 0 },
    ],
    's',
    'rad',
  )
  const c = clip.define(1, { lift: channel }, [{ id: 'contact', at: 1 }])
  const metric: WorldMetric = {
    skeleton: body,
    bindings: [{ channel: 'lift', joint: 'root', component: 'rotation', axis: z }],
    contacts: [{ joint: 'tip', marker: 'contact' }],
    placement: turn,
  }
  const compressed = clip.compress('linear-f32', 0.125, c, metric)
  const world = compressed.loss.world!
  near(world.maximum, 4 * Math.sin(0.125 / 2))
  near(world.upperBound, 0.25)
  assert.equal(world.joint, 'tip')
  assert.equal(world.at, 0.5)
  assert.equal(world.contact, 0)
  assert.throws(
    () => clip.compress('linear-f32', 0.125, c, { ...metric, tolerance: { position: 0.2, contact: 0 } }),
    /worldLoss/,
  )
  assert.throws(
    () =>
      clip.compress('linear-f32', 0.125, c, {
        ...metric,
        bindings: [{ ...metric.bindings[0], component: 'translation' }],
      }),
    /worldMetric/,
  )
  const marked = clip.define(1, { lift: channel }, [{ id: 'contact', at: 0.5 }])
  const baked = clip.bake(marked, [0, 1], 3, metric)
  near(baked.loss.world!.contact, 0)
  assert.deepEqual(baked.sampledAt, [0, 0.5, 1])
})
test('B430–433 | the mixed codec preserves discontinuities and Hermite slopes and rejects changed locked values', () => {
  const c = clip.define(1, {
    gate: curve.step([
      { x: 0, y: 3 },
      { x: 0.5, y: 4 },
    ]),
    lift: curve.hermite([
      { x: 0, y: 0, outSlope: 3 },
      { x: 1, y: 1, inSlope: -1 },
    ]),
  })
  const packed = clip.compress('tracks-f64', 0, c)
  assert.deepEqual(clip.decompress(packed.blob), c)
  assert.equal(packed.loss.maximum, 0)
  assert.equal(clip.resample(c, [0, 1]).loss.channels.gate.maximum, 0.5)
  assert.throws(
    () =>
      clip.compress(
        'tracks-f32',
        1,
        clip.define(1, { lift: curve.hermite([{ x: 0, y: 0.1, locked: true }]) }),
      ),
    /locked/,
  )
  assert.throws(() => clip.compress('linear-f64', 1, c))
})
test('B496–508 | root extraction reconstructs the authored transform and warps only unapplied movement', () => {
  const root = transform.trs([4, 3, 1], quat.multiply(quat.fromAxisAngle(y, 0.7), quarter), [2, 3, 4])
  const part = motion.extractRoot({ x: true, z: true, yaw: true }, { start: tx, previous: tx }, root)
  vector(transform.compose(part.extracted, part.residual), root)
  vector(motion.removeRoot(part, root), part.residual)
  assert.throws(() => motion.removeRoot(part, part.residual))
  const reset = motion.extractRoot({ x: true }, { start: tx, previous: tx, reset: true }, root)
  vector(reset.intent, identity)
  const target = transform.trs([4, 0, 3], quat.fromAxisAngle(y, Math.PI / 4), ones)
  const current = transform.translation([0.6, 0, 0])
  const request = motion.warp(
    { at: 0.5, end: 1, dt: 0.5, remaining: identity, placement: current },
    target,
    tx,
  )
  vector(transform.compose(current, request), target)
  const approval = { approved: true, owner: 'rider', tick: 4, matrix: request } as const
  const committed = motion.applyRoot(approval, { owner: 'rider', tick: 3, matrix: current })
  assert.throws(() => motion.applyRoot(approval, committed))
  const p = trajectory.fromPath([zero, x, [1, 0, 1]], 1)
  vector(motion.project(p, 1, [1, 2, 3]), [0, 0, 3])
  vector(motion.project(p, { normal: y }, [1, 2, 3]), [1, 0, 3])
  assert.throws(() => motion.project(p, { normal: zero }, x))
})
test('B682–693 | solid-angle classification handles either winding, open shells, affine scaling and inverse-transpose normals', () => {
  const mesh = geometry.create({
    key: 'tetra',
    space: 'World',
    positions: [zero, x, y, z],
    corners: [0, 2, 1, 0, 1, 3, 0, 3, 2, 1, 2, 3],
  })
  const surface = field.signedDistance(mesh, 'negativeInside')
  near(field.sample(surface, [0.1, 0.1, 0.1]), -0.1)
  near(field.sample(surface, [2, 0, 0]), 1)
  near(field.distance([1, 1, 1], mesh), 2 / Math.sqrt(3))
  const reversed = field.signedDistance(
    { ...mesh, corners: [...mesh.corners].reverse() },
    'positiveInside',
  )
  near(field.sample(reversed, [0.1, 0.1, 0.1]), 0.1)
  assert.throws(() =>
    field.signedDistance({ ...mesh, corners: [0, 1, 2, ...mesh.corners.slice(3)] }, 'negativeInside'),
  )
  const space = { id: 'World', basis: 'xyz', unit: 'm', originRevision: 2, role: 'world' } as const
  const matrix = transform.compose(turn, transform.scale([2, 1, 1]))
  const map = frame.map(space, { ...space, id: 'View' }, matrix)
  near(field.sample(field.transform(map, surface), [0, 3, 0]), 1)
  const grid = field.scalar({
    space: 'World',
    unit: 'm',
    origin: zero,
    size: [2, 2, 2],
    step: ones,
    values: [1, 1, 1, 1, 1, 1, 1, 1],
  })
  const flow = field.vector(grid, grid, field.constant(grid, 0))
  const at = transform.applyPoint(matrix, [0.5, 0.5, 0.5])
  vector(field.sample(field.transform(map, flow, 'vector'), at), [-1, 2, 0])
  vector(field.sample(field.transform(map, flow, 'gradient'), at), [-1, 0.5, 0])
  vector(field.sample(field.transform(map, flow, 'normal'), at), [
    -2 / Math.sqrt(5),
    1 / Math.sqrt(5),
    0,
  ])
})
test('B372 | weighted controls invert a monotone time axis before scalar evaluation', () => {
  // Independently evaluate a quadratic rational arc with unequal time spacing.
  const points = [
    { x: 0, y: 0 },
    { x: 0.25, y: 1 },
    { x: 1, y: 0 },
  ]
  const weighted = curve.bezier(points, [1, 2, 1])
  near(curve.sample(weighted, 1 / 3), 2 / 3)
  near(curve.derivative(weighted, 1 / 3), 0)
  near(curve.derivative(weighted, 0), 4)
  const baked = curve.resample(weighted, [0, 1 / 3, 1])
  near(baked.keys[1].y, 2 / 3)
  assert.throws(() => curve.bezier(points, [1, 0, 1]))
  assert.throws(() =>
    curve.bezier(
      [
        { x: 0, y: 0 },
        { x: 1, y: 1 },
        { x: 0.5, y: 0 },
      ],
      [1, 1, 1],
    ),
  )
})
test('B404–406 | source and destination clocks have distinct origins, rates and stamps', () => {
  const stream = {
    clock: 'input',
    hz: 120,
    origin: 10,
    samples: [
      { at: 10, value: 2 },
      { at: 12, value: 8 },
    ],
  }
  const target = { clock: 'view', hz: 240, origin: 500, at: 502 }
  const read = time.resample(stream, target, 'linear', 1 / 120)
  near(read.age, 1 / 120)
  assert.equal(read.at, 502)
  assert.equal(read.sourceAt, 10)
  assert.equal(read.nextAt, 12)
  assert.equal(read.value, 5)
  assert.throws(() => time.resample(stream, target, 'hold', 1 / 240), /stale/)
  const a = {
    duration: 1,
    markers: [
      { id: 'L', at: 0.2 },
      { id: 'R', at: 0.6 },
    ],
  }
  assert.throws(
    () =>
      time.synchronize(
        0.4,
        a,
        {
          duration: 1,
          markers: [
            { id: 'R', at: 0.1 },
            { id: 'L', at: 0.4 },
          ],
        },
        'phase',
      ),
    /anchorOrder/,
  )
  assert.equal(time.synchronize(0.4, a, { duration: 2, markers: [] }, 'phase'), 0.8)
})
test('B418–426 | outgoing easing, payload isolation and reversed marker preimages survive a hold interval', () => {
  const track = clip.track([
    clip.keyframe(0, 0, 'smooth'),
    clip.keyframe(1, 2, 'linear'),
    clip.keyframe(2, 3),
  ])
  near(curve.sample(track, 0.25), 0.3125)
  near(curve.derivative(track, 1, 'left'), 0)
  near(curve.derivative(track, 1), 1)
  assert.throws(
    () => clip.track([clip.keyframe(0, 1, 'step'), clip.keyframe(1, 2), clip.keyframe(2, 3)]),
    /mixedStep/,
  )
  const c = clip.define(2, { v: track }, [
    { id: 'heel', at: 0.5 },
    { id: 'turn', at: 2 },
  ])
  const payload = { joint: 'left' }
  const rule = clip.event(c.markers[0], payload)
  payload.joint = 'right'
  assert.equal(clip.event(c, 0, 1, [rule])[0].payload.joint, 'left')
  assert.deepEqual(clip.event(c, 0.5, 1, [rule]), [])
  assert.throws(() => clip.event(c, 0, 1, [rule, rule]))
  const clock = curve.keyframes(
    [
      { x: 0, y: 0 },
      { x: 1, y: 2 },
      { x: 2, y: 2 },
      { x: 4, y: 0 },
    ],
    's',
    's',
  )
  const result = clip.retime(c, clock)
  assert.deepEqual(
    result.markers.map((m) => [result.markerSources[m.id], m.at]),
    [
      ['heel', 0.25],
      ['turn', 1],
      ['heel', 3.5],
    ],
  )
  for (let i = 0; i <= 32; i++)
    near(clip.sample(result, i / 8).v, curve.sample(track, curve.sample(clock, i / 8)))
  assert.throws(() => clip.retime(clip.define(2, { v: curve.step(track.keys) }), clock), /stepReverse/)
})
test('B451–507 | projection and seam correction respect bounds, position, velocity and marker ownership', () => {
  const points = [
    [0, 0],
    [1, 0],
    [0, 1],
  ] as const
  vector(animation.blendSpace2D([1, 1], ...points, 'project'), [0, 0.5, 0.5])
  vector(animation.blendSpace2D([-1, -1], ...points, 'project'), [1, 0, 0])
  assert.throws(() => animation.blendSpace2D([1, 0], [0, 0], [1, 0], [1, 0], 'project'), /degenerate/)
  const outgoing = clip.define(1, { v: curve.linear({ x: 0, y: 1 }, { x: 1, y: 3 }) }, [
    { id: 'foot', at: 1 },
  ])
  const incoming = clip.define(1, { v: curve.linear({ x: 0, y: 0 }, { x: 1, y: 1 }) }, [
    { id: 'foot', at: 0 },
  ])
  const stitched = motion.stitch(outgoing, incoming, { duration: 0.5 })
  near(curve.sample(stitched.channels.v, 1), 3)
  near(curve.derivative(stitched.channels.v, 1, 'left'), 2)
  near(curve.derivative(stitched.channels.v, 1), 2)
  near(curve.sample(stitched.channels.v, 1.5), 0.5)
  near(curve.derivative(stitched.channels.v, 1.5), 1)
  assert.deepEqual(stitched.markers, [{ id: 'foot', at: 1 }])
  near(clip.sample(motion.stitch(outgoing, incoming, { duration: 0.5, align: ['v'] }), 2).v, 4)
  assert.throws(() => motion.stitch(outgoing, incoming, { duration: 2 }))
  assert.throws(() =>
    motion.stitch(outgoing, clip.define(1, incoming.channels, [{ id: 'foot', at: 0.2 }]), {
      duration: 0.5,
    }),
  )
})
test('B405 | exact clock brackets include the arriving tick even when floating division rounds down', () => {
  assert.ok((29 / 50) * 100 < 58)
  const observed = time.resample(
    {
      clock: 'source',
      hz: 100,
      samples: [
        { at: 57, value: 0 },
        { at: 58, value: 1 },
      ],
    },
    { clock: 'target', hz: 50, at: 29 },
    'hold',
    0,
  )
  assert.equal(observed.sourceAt, 58)
  assert.equal(observed.age, 0)
  assert.equal(observed.value, 1)
})
test('B683–693 | affine field composition checks frame revisions, differentiates transformed vectors and rejects flat shells', () => {
  const space = { id: 'Grid', unit: 'm', basis: 'xyz', originRevision: 2, role: 'world' } as const
  const map = frame.map(
    space,
    { ...space, id: 'World' },
    transform.compose(turn, transform.scale([2, 1, 1])),
  )
  const f = field.scalar({
    space: 'Grid',
    unit: 'm/s',
    origin: zero,
    step: ones,
    size: [2, 2, 2],
    values: [0, 1, 0, 1, 0, 1, 0, 1],
  })
  const empty = field.constant(f, 0)
  const flow = field.vector(f, f, empty)
  const mapped = field.transform(map, flow, 'vector')
  const at = transform.applyPoint(map.matrix, [0.5, 0.5, 0.5])
  near(field.divergence(mapped, at), 1)
  vector(field.curl(mapped, at), [0, 0, 0.5])
  const restored = field.transform(frame.inverse(map), mapped)
  vector(field.sample(restored, [0.5, 0.5, 0.5]), [0.5, 0.5, 0])
  const other = frame.inverse(map)
  assert.throws(() => field.transform({ ...other, from: { ...other.from, originRevision: 3 } }, mapped))
  assert.throws(
    () =>
      field.signedDistance(
        {
          space: 'Grid',
          positions: [zero, x, y, [1, 1, 0]],
          corners: [0, 2, 1, 0, 1, 3, 0, 3, 2, 1, 2, 3],
        },
        'negativeInside',
      ),
    /volume/,
  )
})
