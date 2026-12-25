import assert from 'node:assert/strict'
import test from 'node:test'
import { declarationSource, declarationWriter } from '../packages/engine/src/authoring'
import {
  blendAt,
  blendTree,
  compileBlendTree,
  clip,
  channel,
  track,
  keyframe,
  pingPong,
  loop,
  drive,
  joint,
  skeleton,
  turn,
  slide,
  offset,
  space,
  compileSkeleton,
  compileClip,
  rig,
  rigResult,
  compileRig,
  compileRigResult,
  inspectRig,
  type JointBuffer,
  type JointPose,
  type Rig,
} from '../packages/engine/src/animation'
import {
  seconds,
  ok,
  err,
  issue,
  type Result,
  type SourcePath,
} from '../packages/engine/src/composition'
import { quantity, convert } from '../packages/engine/src/units'

function value<T>(result: Result<T>) {
  if (!result.ok) assert.fail(JSON.stringify(result.error))
  return result.value
}
function problem(result: Result<unknown>, code: string, path: SourcePath) {
  if (result.ok) assert.fail(code)
  assert.equal(result.error.code, code, JSON.stringify(result.error))
  assert.deepEqual(result.error.path, path)
  assert.deepEqual(JSON.parse(JSON.stringify(result.error)), result.error)
  return result.error
}
const m = (x: number) => quantity('m', x)
const speed = (x: number) => quantity('m/s', x)
const stage = space('Explorer', 'm')
const shoe = skeleton(
  stage,
  joint('Toe', 'Foot', offset('m', 0, -0.1, 0.18)),
  joint('Foot', 'Shin', offset('m', 0, -0.4, 0), turn('x', drive('pitch', 'deg'))),
  joint('Shin', null, slide('y', drive('height', 'm')), turn('y', drive('pitch', 'deg'))),
)
function step(f: number, flip = false) {
  const rows = [
    channel(
      'height',
      pingPong(track('m', keyframe(seconds(0), m(0.5)), keyframe(seconds(0.5), m(0.5 + 0.2 * f)))),
    ),
    channel(
      'expression',
      track(
        'normalized',
        keyframe(seconds(0), quantity('normalized', 0)),
        keyframe(seconds(1), quantity('normalized', 1)),
      ),
    ),
    channel(
      'pitch',
      loop(
        track(
          'deg',
          keyframe(seconds(0), quantity('deg', -10)),
          keyframe(seconds(1), quantity('deg', 20 * f)),
        ),
      ),
    ),
  ]
  return clip(flip ? rows.reverse() : rows)
}
const pace = blendTree(
  'm/s',
  blendAt(speed(0), step(0)),
  blendAt(speed(3), step(1, true)),
  blendAt(speed(7), step(2)),
)
const authored = rig(shoe, pace)

function equals(frame: JointBuffer<typeof shoe>, pose: JointPose<typeof shoe>) {
  assert.deepEqual(frame.space, pose.space)
  assert.deepEqual(frame.order, ['Shin', 'Foot', 'Toe'])
  for (const [i, id] of frame.order.entries()) {
    assert.deepEqual([...frame.positions.subarray(3 * i, 3 * i + 3)], pose.joints[id].position)
    assert.deepEqual([...frame.rotations.subarray(4 * i, 4 * i + 4)], pose.joints[id].rotation)
  }
}

test('Compile a clip and a skeleton once. Missing, extra and repeated channels are explicit, even when rows change order', () => {
  const source = rig(shoe, step(1))
  assert.deepEqual(value(rigResult(ok(shoe), ok(step(1)))), source)
  const failed = err(issue('asset.pending', { kind: 'rejection', path: ['file'] }))
  assert.deepEqual(rigResult(shoe, failed), failed)
  assert.deepEqual(rigResult(failed, pace), failed)
  const definition: Rig<typeof shoe, typeof pace> = authored
  const compiled = compileRig(source)
  const reference = compileSkeleton(shoe),
    timeline = compileClip(step(1))
  const names = compiled.bindings.map((b) => b.id)
  assert.deepEqual(names, ['pitch', 'height'])
  assert.equal(compiled.bindings[0].uses.length, 2)
  assert.deepEqual(compiled.bindings[0].channels, [['motion', 'channels', 2]])
  assert.equal(compiled.driver, null)
  assert.equal(compiled.duration, 1)
  const target = compiled.createBuffer()
  equals(target, reference.rest)
  for (const t of [-0.5, 0, 0.25, 0.9999995, 1, 1.1, 2 ** 20, 0.101, 0.25]) {
    const pose = value(reference.read(value(timeline.read(t))))
    assert.deepEqual(value(compiled.read(t)), pose)
    assert.equal(value(compiled.readInto(target, t)), target)
    equals(target, pose)
  }
  const plan = compileRig(definition)
  assert.deepEqual(plan.driver, { unit: 'm/s', stops: [0, 3, 7] })
  assert.deepEqual(
    plan.bindings[0].channels,
    [2, 0, 2].map((j, i) => ['motion', 'stops', i, 'clip', 'channels', j]),
  )
  assert.equal(Object.isFrozen(plan.bindings[0].channels[0]), true)
  assert.deepEqual(JSON.parse(JSON.stringify(inspectRig(plan))), inspectRig(plan))
  const walking: Result<JointPose<typeof shoe>> = plan.read(0.3, convert(quantity('km/h', 18), 'm/s'))
  assert.deepEqual(walking, plan.read(0.3, speed(5)))
  if (false) {
    // @ts-expect-error A clip has no driver.
    compiled.read(1, speed(1))
    // @ts-expect-error The blend tree requires its driving quantity.
    plan.read(1)
    // @ts-expect-error Stops are in metres per second.
    plan.readInto(target, 1, m(4))
    const noPitch = clip(
      channel('height', track('m', keyframe(seconds(0), m(0)), keyframe(seconds(1), m(1)))),
    )
    // @ts-expect-error A required channel is absent.
    rig(shoe, noPitch)
    // @ts-expect-error Angular channels cannot be supplied to a length input.
    rig(skeleton(stage, joint('Root', null, slide('x', drive('pitch', 'm')))), pace)
  }
})
test('Reordered stops, jumps, reversals and sub-ticks agree with the original two-step evaluator over 2,400 poses', () => {
  const plan = compileRig(authored)
  const body = compileSkeleton(shoe)
  const motion = compileBlendTree(pace)
  const first = plan.createBuffer(),
    second = plan.createBuffer()
  const earlier = value(plan.read(0.125, speed(2)))
  const retained = value(plan.readInto(second, 0.125, speed(2)))
  const drivers = [-2, 0, 1.5, 2.9999999, 3, 5, 7, 8]
  for (let i = 0; i < 2400; i++) {
    const t = (((i * 907) % 2400) - 237) / 59.94,
      driver = speed(drivers[i % drivers.length])
    const expected = value(body.read(value(motion.read(t, driver))))
    const direct = value(plan.read(t, driver))
    assert.deepEqual(direct, expected)
    equals(value(plan.readInto(first, t, driver)), direct)
  }
  equals(retained, earlier)
  assert.deepEqual(value(plan.read(0.125, speed(2))), earlier)
  assert.equal(Object.isFrozen(earlier.joints.Foot.position), true)
  assert.equal(Object.isFrozen(plan.ir.motion), true)
  assert.notEqual(plan.ir.motion, pace)
  assert.equal(Object.isFrozen(pace), false)
})
test('Nested compile diagnostics keep source locations for time, parent, missing channel and unit failures in both formats', () => {
  for (const format of ['yaml', 'json'] as const) {
    for (const [change, code, path, expected] of [
      [
        (d: any) => (d.skeleton.joints[0].parent = 'Unknown'),
        'animation.parent',
        ['skeleton', 'joints', 0, 'parent'],
        'Unknown',
      ],
      [
        (d: any) => (d.skeleton.joints[1].steps[1].value.id = 'missing'),
        'animation.missingInput',
        ['skeleton', 'joints', 1, 'steps', 1, 'value', 'id'],
        'missing',
      ],
      [
        (d: any) => (d.skeleton.joints[2].steps[0].value.unit = 'cm'),
        'unit.mismatch',
        ['skeleton', 'joints', 2, 'steps', 0, 'value', 'unit'],
        'cm',
      ],
      [
        (d: any) => {
          d.skeleton.joints[2].steps.splice(1, 1)
          d.skeleton.joints[1].steps[1].value.unit = 'rad'
        },
        'unit.mismatch',
        ['motion', 'stops', 0, 'clip', 'channels', 2, 'track', 'unit'],
        'deg',
      ],
      [
        (d: any) => (d.motion.stops[2].clip.channels[0].track.keys[1].at = 0),
        'animation.order',
        ['motion', 'stops', 2, 'clip', 'channels', 0, 'track', 'keys', 1, 'at'],
        '0',
      ],
      [
        (d: any) => (d.motion.stops[2].at.value = 3),
        'animation.stopOrder',
        ['motion', 'stops', 2, 'at'],
        '3',
      ],
    ] as const) {
      const doc = JSON.parse(JSON.stringify(authored))
      change(doc)
      const text = value(declarationWriter(format)(doc))
      const mapper = declarationSource(text, format)
      const failure = problem(compileRigResult(value(mapper.read())), code, [...path])
      assert.equal(failure.phase, 'compile')
      const [location] = mapper.diagnose(failure)
      assert.equal(location.match, 'exact')
      assert.ok(text.slice(location.start.offset, location.end.offset).includes(expected))
    }
  }
})
test('Failed evaluation never commits part of the next frame, including after transfer or output substitution', () => {
  const length = Number.MAX_VALUE
  const trackY = track('m', keyframe(seconds(0), m(-length)), keyframe(seconds(1), m(length)))
  const source = rig(
    skeleton(
      stage,
      joint('Mount', null, slide('y', drive('value', 'm'))),
      joint('Tool', 'Mount', offset('m', 0, length, 0)),
    ),
    clip(channel('value', trackY)),
  )
  const plan = compileRig(source)
  const frame = value(plan.readInto(plan.createBuffer(), 0))
  const previous = structuredClone(frame)
  problem(plan.readInto(frame, 1), 'math.nonFinite', ['skeleton', 'joints', 1, 'steps', 0])
  problem(plan.readInto(frame, NaN), 'animation.time', ['time'])
  assert.deepEqual(frame, previous)
  assert.equal(value(plan.readInto(frame, 0.5)).positions[4], length)
  problem(compileRig(source).readInto(frame, 0), 'animation.buffer', ['buffer'])
  let touched = false
  problem(
    plan.readInto(
      {
        ...frame,
        get positions() {
          touched = true
          return frame.positions
        },
      },
      0,
    ),
    'animation.buffer',
    ['buffer'],
  )
  assert.equal(touched, false)
  structuredClone(frame.positions.buffer, { transfer: [frame.positions.buffer] })
  problem(plan.readInto(frame, 0), 'animation.buffer', ['buffer'])
  assert.deepEqual(value(plan.readInto(plan.createBuffer(), 0)), previous)
  const flexible = compileRig(JSON.parse(JSON.stringify(authored)) as unknown)
  const next = flexible.createBuffer()
  const rest = structuredClone(next)
  problem(flexible.readInto(next, 1), 'animation.driver', ['driver'])
  problem(flexible.readInto(next, 1, m(3)), 'unit.mismatch', ['driver', 'unit'])
  assert.deepEqual(next, rest)
  const fixed = compileRig(JSON.parse(JSON.stringify(source)) as unknown)
  problem(fixed.read(1, speed(5)), 'animation.driver', ['driver'])
})
