import assert from 'node:assert/strict'
import { curve } from 'everlight-engine/curves'
import { time } from 'everlight-engine/time'
import { check } from './check.js'
const a = { x: 0, y: 0 },
  b = { x: 1, y: 1 },
  m = { x: 0.5, y: 0.75 }
const c = curve.linear(a, b),
  cubic = curve.bezier(0, 0, 1, 1),
  step = curve.step([a, b])
const peak = curve.keyframes([a, m, b]),
  locked = curve.keyframes([a, { ...m, locked: true }, b])
const equals: typeof assert.deepEqual = assert.deepEqual
check(
  369,
  () => equals(curve.sample(curve.constant(3), -2), 3),
  () => equals(curve.constant(0).keys, [a]),
  () => curve.constant(NaN),
)
check(
  370,
  () => equals(curve.sample(curve.linear(a, b), 0.25), 0.25),
  () => equals(curve.linear(a, b, 'm', 'rad').axis, 'm'),
  () => curve.linear(b, a),
)
check(
  371,
  () => equals(curve.sample(curve.step([a, b]), 0.99), 0),
  () => equals(curve.sample(curve.step([a, b]), 1), 1),
  () => curve.step([]),
)
check(
  372,
  () => {
    equals(curve.sample(curve.bezier(0, 0, 1, 1), 0.25), 0.15625)
    const weighted = curve.bezier([a, { x: 0.5, y: 1 }, { x: 1, y: 0 }], [1, 2, 1])
    assert.ok(Math.abs(curve.sample(weighted, 0.5) - 2 / 3) < 1e-12)
  },
  () => equals(curve.sample(curve.bezier(1, 1, 1, 1), 1), 1),
  () => curve.bezier([a, b, m, b], [1, 2, 2, 1]),
)
check(
  373,
  () =>
    equals(
      curve.sample(
        curve.hermite([
          { ...a, outSlope: 2 },
          { x: 2, y: 0 },
        ]),
        1,
      ),
      0.5,
    ),
  () => equals(curve.hermite([b]).keys, [b]),
  () => curve.hermite([{ ...a, inSlope: NaN }]),
)
check(
  374,
  () => equals(curve.catmullRom([a, m, b]).keys[1].outSlope, 1),
  () => equals(curve.catmullRom([a, b]).keys[0].outSlope, 1),
  () => curve.catmullRom([a, a]),
)
check(
  375,
  () => equals(curve.sample(curve.bspline([0, 0, 1, 1], [0, 0, 0, 0, 1, 1, 1, 1], 3), 0.25), 0.15625),
  () => equals(curve.sample(curve.bspline([0, 1, 0], [0, 0, 0.25, 1, 1], 1), 0.25), 1),
  () => curve.bspline([0, 1], [0, 0, 1], 1),
)
check(
  376,
  () => equals(curve.keyframes([a, b]).keys, [a, b]),
  () => equals(curve.keyframes([a]).keys, [a]),
  () => curve.keyframes([a, a]),
)
check(
  377,
  () => equals(curve.sample(c, 0.75), 0.75),
  () => equals(curve.sample(c, 2), 1),
  () => curve.sample(c, NaN),
)
check(
  378,
  () => {
    equals(curve.derivative(cubic, 0.5), 1.5)
    equals(curve.derivative(peak, 0.5, 'left'), 1.5)
    equals(curve.derivative(peak, 0.5, 'right'), 0.5)
  },
  () => equals(curve.derivative(step, 1), 0),
  () => curve.derivative(c, Infinity),
)
check(
  379,
  () => {
    const report = curve.integral(cubic, 0, 1, 1e-12)
    assert.ok(Math.abs(report.value - 0.5) <= report.error)
    equals(report.unit, 'ratio*s')
    equals(report.withinTolerance, true)
  },
  () => equals(curve.integral(c, 1, 0), -0.5),
  () => curve.integral(c, 1, NaN),
)
check(
  380,
  () => equals(curve.resample(c, [0, 0.25, 1]).keys[1], { x: 0.25, y: 0.25 }),
  () => equals(curve.resample(c, [1]).keys, [b]),
  () => curve.resample(c, [1, 1]),
)
check(
  381,
  () => equals(curve.smooth(peak).keys[1].y, 0.625),
  () => equals(curve.smooth(locked), locked),
  () => curve.smooth({ ...c, keys: [] }),
)
check(
  382,
  () => equals(curve.sample(curve.reverse(c), 0.25), 0.75),
  () => equals(curve.reverse(curve.hermite([{ ...a, outSlope: 3 }, b])).keys[1].inSlope, -3),
  () => curve.reverse(step),
)
check(
  383,
  () => equals(curve.remap(c, 2, 4).keys[1].x, 6),
  () => equals(curve.derivative(curve.remap(cubic, 0, 0.5), 0.25), 3),
  () => curve.remap(c, 0, 0),
)
check(
  384,
  () => equals(curve.trim(cubic, 0.25, 0.75).keys[0].outSlope, 1.125),
  () => equals(curve.trim(c, 0, 1), c),
  () => curve.trim(c, 0, 0),
)
check(
  385,
  () => equals(curve.concat(c, curve.linear(b, { x: 2, y: 2 })).keys.length, 3),
  () => equals(curve.concat(c, curve.constant(1)).keys.length, 2),
  () => curve.concat(c, c),
)
check(
  386,
  () => equals(curve.sample(curve.blend(c, curve.constant(1), 0.5), 0), 0.5),
  () => equals(curve.blend(c, c, 1), c),
  () => curve.blend(c, curve.constant(1, 's', 'kg'), 1),
)
check(
  387,
  () => {
    const reduced = curve.simplify(peak, 0.25, { markers: [0.125], markerTolerance: 0.1 })
    equals(reduced.keys, [a, b])
    equals(reduced.loss, { maximum: 0.25, at: 0.5, marker: 0.0625, removed: 1 })
  },
  () => equals(curve.simplify(locked, 1), locked),
  () => curve.simplify(peak, 0.25, { markers: [0.5], markerTolerance: 0 }),
)
check(
  388,
  () => equals(curve.fit([a, m, b], 's', 'm', 0.25).residuals, [0, -0.25, 0]),
  () => equals(curve.fit([a, b]).maxError, 0),
  () => curve.fit([a, b], 's', 'm', -1),
)
check(
  394,
  () => equals(time.offset(1, -2), -1),
  () => equals(time.offset(0, 0), 0),
  () => time.offset(NaN, 0),
)
check(
  395,
  () => {
    equals(time.scale(4, 0.25), 1)
    equals(time.scale({ numerator: 2, denominator: 3 }, 10, 16), 14)
  },
  () => {
    equals(time.scale({ numerator: -1, denominator: 2 }, 10, 11), 10)
    equals(time.scale({ numerator: 2, denominator: 2 }, Number.MAX_SAFE_INTEGER, -7), -7)
  },
  () => time.scale({ numerator: 1, denominator: 0 }, 0, 1),
)
check(
  396,
  () => equals(time.reverse(0.25, 1), 0.75),
  () => equals(time.reverse(1, 1), 0),
  () => time.reverse(NaN, 1),
)
check(
  397,
  () => equals(time.loop(-0.25, 1), 0.75),
  () => equals(time.loop(-1, 1), 0),
  () => time.loop(0, 0),
)
check(
  398,
  () => equals(time.pingPong(1.25, 1), 0.75),
  () => equals(time.pingPong(1, 1), 1),
  () => time.pingPong(1, -1),
)
check(
  399,
  () => equals(time.clamp(3, 0, 2), 2),
  () => equals(time.clamp(1, 0, 0), 0),
  () => time.clamp(Infinity, 0, 1),
)
check(
  400,
  () => equals(time.normalize(1, 0, 4), 0.25),
  () => equals(time.normalize(-1, 0, 1), -1),
  () => time.normalize(0, 1, 1),
)
check(
  401,
  () => equals(time.quantize(0.625, 4), 0.5),
  () => {
    equals(time.quantize(-0.125, 4), -0.25)
    equals(time.quantize(-0.125, 4, 'nearestEven'), 0)
    equals(time.quantize(-0.375, 4, 'nearestEven'), -0.5)
  },
  () => time.quantize(1, 0),
)
check(
  402,
  () => {
    equals(time.remap(1, 0, 2, 4, 0), 2)
    const map = curve.hermite(
      [
        { x: 0, y: 0, outSlope: 4 },
        { x: 1, y: 0, inSlope: -4 },
      ],
      's',
      's',
    )
    equals(
      time.remap(map, 0, 1).spans.map((s) => [s.start, s.end, s.from, s.to]),
      [
        [0, 0.5, 0, 1],
        [0.5, 1, 1, 0],
      ],
    )
  },
  () => equals(time.remap(0, 0, 2, 1, 1), 1),
  () => time.remap(1, 2, 1, 0, 1),
)
check(
  403,
  () => equals(time.phase(-1, 4), 0.75),
  () => equals(time.phase(4, 4), 0),
  () => time.phase(0, 0),
)
check(
  404,
  () => {
    equals(time.synchronize(2, 1, 3, 0, 8), 4)
    const leader = {
        duration: 1,
        markers: [
          { id: 'L', at: 0.2 },
          { id: 'R', at: 0.6 },
        ],
      },
      follower = {
        duration: 2,
        markers: [
          { id: 'L', at: 0.4 },
          { id: 'R', at: 1.2 },
        ],
      }
    assert.ok(Math.abs(time.synchronize(0.3, leader, follower) - 0.6) < 1e-12)
  },
  () =>
    equals(
      time.synchronize(0.25, { duration: 1, markers: [] }, { duration: 2, markers: [] }, 'phase'),
      0.5,
    ),
  () => time.synchronize(0.25, { duration: 1, markers: [] }, { duration: 2, markers: [] }),
)
check(
  405,
  () => {
    equals(time.resample(15, 60), 0.25)
    equals(
      time.resample(
        {
          clock: 'capture',
          hz: 4,
          samples: [
            { at: 8, value: 4 },
            { at: 12, value: 6 },
          ],
        },
        { clock: 'sim', hz: 60, at: 135 },
        'linear',
      ),
      { at: 135, value: 4.5, sourceAt: 8, nextAt: 12, age: 0.25, clock: 'sim', sourceClock: 'capture' },
    )
  },
  () => equals(time.resample([{ at: 2, value: 4 }], 3, 'hold', 1).age, 1),
  () => time.resample([{ at: 2, value: 4 }], 3, 'hold', 0.5),
)
check(
  406,
  () => {
    equals(time.delay(1, 0.5), 0.5)
    const first = time.delay(1, -1, { capacity: 1, sample: { at: 1, value: 3 } })
    equals(first.value, -1)
    const second = time.delay(1, -1, {
      capacity: 1,
      sample: { at: 2, value: 6 },
      state: JSON.parse(JSON.stringify(first.state)),
    })
    equals([second.value, second.sourceAt, second.age, second.state.pending.length], [3, 1, 1, 1])
  },
  () => equals(time.delay(0, -1, { capacity: 1, sample: { at: 1, value: 3 } }).value, 3),
  () =>
    time.delay(2, 0, {
      capacity: 1,
      sample: { at: 2, value: 3 },
      state: time.delay(2, 0, { capacity: 1, sample: { at: 1, value: 1 } }).state,
    }),
)
check(
  407,
  () => equals(time.window(1, 0, 0), true),
  () => equals(time.window(0, 1, 0), false),
  () => time.window(0, NaN, 1),
)
