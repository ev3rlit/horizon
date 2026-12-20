import assert from 'node:assert/strict'
import { cpus } from 'node:os'
import {
  joint,
  skeleton,
  offset,
  slide,
  turn,
  drive,
  space,
  channel,
  track,
  loop,
  keyframe,
  clip,
  blendTree,
  blendAt,
  rig,
  compileRig,
  compileSkeleton,
  compileBlendTree,
} from 'everlight-engine/animation'
import { seconds } from 'everlight-engine/composition'
import { quantity } from 'everlight-engine/units'

const frames = 3600,
  rate = 60
const speed = (x) => quantity('m/s', x)
const walker = skeleton(
  space('Explorer', 'm'),
  joint('Pelvis', null, slide('y', drive('height', 'm')), turn('y', drive('heading', 'rad'))),
  joint('Chest', 'Pelvis', offset('m', 0, 0.35, 0), turn('z', drive('lean', 'rad'))),
  joint('Head', 'Chest', offset('m', 0, 0.38, 0.04), turn('x', drive('look', 'rad'))),
  [-1, 1].flatMap((s) => {
    const side = s < 0 ? 'Left' : 'Right'
    const angle = (name) => turn('x', drive(side + name, 'rad'))
    return [
      joint(side + 'Hip', 'Pelvis', offset('m', s * 0.111, 0, -0.013), angle('stride')),
      joint(side + 'Knee', side + 'Hip', offset('m', s * 0.015, -0.42, 0.049), angle('bend')),
      joint(side + 'Ankle', side + 'Knee', offset('m', s * 0.009, -0.348, -0.032), angle('tilt')),
      joint(side + 'Toe', side + 'Ankle', offset('m', 0, -0.16, 0.2)),
      joint(side + 'Shoulder', 'Chest', offset('m', s * 0.213, 0.075, 0.004), angle('swing')),
      joint(side + 'Elbow', side + 'Shoulder', offset('m', s * 0.097, -0.292, -0.05), angle('reach')),
      joint(side + 'Hand', side + 'Elbow', offset('m', s * -0.015, -0.232, 0.137)),
    ]
  }),
)
const skeletonPlan = compileSkeleton(walker)
function makeClip(amplitude) {
  return clip(
    skeletonPlan.inputs.map(({ id, unit }, i) => {
      const sign = id.startsWith('Left') ? -1 : 1
      const keys = Array.from({ length: 17 }, (_, k) => {
        const wave = sign * Math.sin(((k % 16) * Math.PI) / 8 + i) * amplitude
        const amount = id === 'height' ? 0.933 + 0.03 * wave : 0.4 * wave
        return keyframe(seconds(k / 16), quantity(unit, amount))
      })
      return channel(id, loop(track(unit, keys)))
    }),
  )
}
const motion = blendTree(
  'm/s',
  blendAt(speed(0), makeClip(0.03)),
  blendAt(speed(3), makeClip(0.6)),
  blendAt(speed(7), makeClip(1)),
)
const blendPlan = compileBlendTree(motion)
const plan = compileRig(rig(walker, motion))
const buffer = plan.createBuffer()
const queries = Array.from({ length: frames }, (_, i) => [
  i / rate,
  speed(3.5 * (1 - Math.cos(i * 0.03))),
])
const toe = plan.order.indexOf('LeftToe') * 3 + 1
const y = (pose) => pose.joints.LeftToe.position[1]
function value(result) {
  if (!result.ok) assert.fail(JSON.stringify(result.error))
  return result.value
}
const twoStep = (t, s) => value(skeletonPlan.read(value(blendPlan.read(t, s))))
const linked = (t, s) => value(plan.read(t, s))
const buffered = (t, s) => value(plan.readInto(buffer, t, s))
for (const [t, s] of queries) {
  const reference = twoStep(t, s)
  assert.deepEqual(linked(t, s), reference)
  const result = buffered(t, s)
  for (const [row, id] of plan.order.entries()) {
    const expected = reference.joints[id]
    assert.deepEqual([...result.positions.subarray(row * 3, row * 3 + 3)], expected.position)
    assert.deepEqual([...result.rotations.subarray(row * 4, row * 4 + 4)], expected.rotation)
  }
}
let checksum
function measure(run) {
  let sum = 0
  const start = performance.now()
  for (const [time, s] of queries) sum += run(time, s)
  const elapsed = performance.now() - start
  checksum ??= sum
  assert.equal(sum, checksum)
  return elapsed
}
const tests = {
  separate: (t, s) => y(twoStep(t, s)),
  linked: (t, s) => y(linked(t, s)),
  reused: (t, s) => buffered(t, s).positions[toe],
}
const order = Object.keys(tests)
const samples = Object.fromEntries(order.map((k) => [k, []]))
for (let i = 0; i <= 4; i++) {
  for (const key of [...order, ...order.toReversed()]) {
    const time = measure(tests[key])
    if (i) samples[key].push(time)
  }
}
const results = Object.fromEntries(
  order.map((key) => {
    const times = samples[key]
    const sorted = times.toSorted((a, b) => a - b)
    return [key, { medianMs: (sorted[3] + sorted[4]) / 2, times }]
  }),
)
console.log(
  JSON.stringify(
    {
      node: process.version,
      cpu: cpus()[0].model,
      frames,
      rate,
      joints: plan.order.length,
      channels: plan.bindings.length,
      checksum,
      results,
    },
    null,
    2,
  ),
)
