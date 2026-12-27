import { test } from 'node:test'
import assert from 'node:assert/strict'
import { evaluate, perspective, type Pose, type Rig } from '../../packages/engine/src/camera/index.js'
import { compile, derive, rig, type Plan } from '../../packages/engine/src/cinematic/index.js'
import { get, scene, plan, presets } from './fixture.js'
import { tracking } from './tracking.js'

const control = { seq: 1, dt: 0, aspect: 2.32 }
const player: Rig = { mode: 'follow', offset: [0, 0, 8], lens: perspective(2 * Math.atan(0.5)) }
const angle = (a: Pose, b: Pose) =>
  (360 / Math.PI) *
  Math.acos(Math.min(1, Math.abs(a.rotation.reduce((n, x, i) => n + x * b.rotation[i], 0))))
const diff = (a: Pose, b: Pose, dt = 1) => a.position.map((x, i) => (x - b.position[i]) / dt)
function join(source: Plan, frame: number, hz: number) {
  function at(side: 'in' | 'out', offset: number) {
    const f = frame + (offset * 24) / hz
    const pose = (camera: Rig, progress?: number) =>
      get(
        evaluate(
          camera,
          { target: [0.25 * Math.sin((f * Math.PI) / 144), 1, 0], generation: 3 },
          { ...control, progress },
        ),
      ).display
    if (frame === 2880 && side === 'out') return pose(player)
    const {
      definition: { body },
      section: {
        span: [start, end],
      },
    } = get(source.inspect(frame - (side === 'in' ? 1 : 0)))
    assert('verticalRad' in body)
    return pose({ ...body, lens: perspective(body.verticalRad) }, (f - start) / (end - start))
  }
  const a = at('in', -1),
    b = at('in', 0),
    c = at('out', 0),
    d = at('out', 1)
  const left = diff(b, a, 1 / hz),
    right = diff(d, c, 1 / hz)
  assert.deepEqual(b.lens, c.lens)
  // At least one side is the straight follow rig with fixed orientation.
  assert(Math.min(angle(a, b), angle(c, d)) < 1e-6)
  return {
    frame,
    hz,
    metres: Math.hypot(...diff(b, c)),
    degrees: angle(b, c),
    speedDelta: Math.hypot(...left.map((v, i) => v - right[i])),
    spinDelta: Math.abs(angle(a, b) - angle(c, d)) * hz,
  }
}
test('P1-A • match moving socket, velocity and aim at entry, return and handoff', () => {
  const old = join(plan, 2592, 120)
  assert(old.speedDelta > 0.02)
  const results = [2112, 2592, 2880].flatMap((f) => [24, 60, 120].map((hz) => join(tracking, f, hz)))
  console.log(JSON.stringify({ old, results }))
  for (const r of results) {
    assert(
      r.metres <= 0.001 && r.degrees <= 0.01 && r.speedDelta <= 0.02 && r.spinDelta <= 0.1,
      JSON.stringify(r),
    )
  }
  for (const frame of [0, 2111, 2592, 2879])
    assert.deepEqual(get(tracking.inspect(frame)), get(plan.inspect(frame)))
})
test('P1-A • target translation preserves world axes, raw progress must be in range before easing', () => {
  const camera: Rig = {
    mode: 'rail',
    pathSpace: 'target',
    pathEase: 'smoothstep',
    rail: [
      [0, 0, 8],
      [4, 0, 8],
    ],
    lens: perspective(1),
  }
  const subject = { target: [2, 1, 0] as const, rotation: [0, 1, 0, 0] as const, generation: 1 }
  assert.deepEqual(
    get(evaluate(camera, subject, { ...control, progress: 0.25 })).base.position,
    [2.625, 1, 8],
  )
  for (const progress of [-0.1, 1.1, NaN])
    assert(!evaluate(camera, subject, { ...control, progress }).ok)
  const wrong = rig('invalidEase', {
    mode: 'follow',
    offset: [0, 0, 8],
    verticalRad: 1,
    damping: 0,
    pathEase: 'smoothstep',
  })
  assert(!derive(scene, 'flight', wrong).ok)
  assert(!compile(scene, [...presets, wrong]).ok)
})
