import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import {
  attach,
  blend,
  blurDiameter,
  cubicRail,
  evaluate,
  focusDistance,
  frameHeight,
  intersects,
  lookAt,
  orthographic,
  perspective,
  physicalLens,
  project,
  railPoint,
  ray,
  rig,
  solve,
  toRenderCamera,
  zoomAt,
  type Pose,
  type Vec3,
} from '../../packages/engine/src/camera/index.js'
import type { Result } from '../../packages/engine/src/cinematic/result.js'
const cases = JSON.parse(
  readFileSync(
    new URL('../../docs/features/cinematic-engine/fixtures/02/cases.json', import.meta.url),
    'utf8',
  ),
).cases
const good = <T>(r: Result<T>): T => {
  assert.ok(r.ok, JSON.stringify(r))
  return r.value
}
const error = (r: Result<unknown>, code: string) => {
  assert.equal(r.ok, false)
  if (!r.ok) assert.equal(r.error.code, 'cine.' + code)
}
const near = (a: number, b: number, eps = 1e-8) => assert.ok(Math.abs(a - b) < eps, [a, b].join(' vs '))
const pose: Pose = { position: [0, 0, 0], rotation: [0, 0, 0, 1], lens: perspective(2 * Math.atan(0.5)) }
const target: Vec3 = [0, 0, -8]
const orth = { ...pose, lens: orthographic(8) }
const input = { dt: 1 / 120, seq: 1, aspect: 16 / 9 }
test('P2-A · independently project both target edges, including dolly zoom and orthographic', () => {
  const { height, targetM, depthM, expectedPx } = cases['P2-A']
  const dolly = good(frameHeight(pose, target, targetM, 540, height, 'dolly'))
  const zoom = good(frameHeight(pose, target, targetM, 540, height, 'lens'))
  const combo = good(frameHeight(dolly, target, targetM, 270, height, 'lens'))
  for (const [i, p] of [pose, dolly, zoom, combo, orth].entries()) {
    depthM.forEach((z: number, j: number) => {
      const screen = (y: number) => good(project(p, [0, y, -z], 1920, height)).y
      near(screen(-targetM / 2) - screen(targetM / 2), expectedPx[i]?.[j] ?? 270)
    })
  }
  error(frameHeight(orth, target, 2, 540, height, 'dolly'), 'projection')
  error(blend(pose, orth, 0.5), 'projection')
  error(project(pose, [0, 0, 10], 1920, height), 'projection')
  assert.deepEqual(toRenderCamera(orth), {
    position: pose.position,
    rotation: pose.rotation,
    projection: 'orthographic',
    height: 8,
    near: 0.1,
    far: 1000,
  })
})
test('P2-A · cursor zoom retains a ground point and rejects rays parallel to the given plane', () => {
  for (const p of [pose, orth]) {
    const size = [1920, 1080] as const,
      pixel = [400, 600] as const
    const r = good(ray(p, ...pixel, ...size))
    const point = r.direction.map((v, i) => r.origin[i] - (v * 8) / r.direction[2]) as unknown as Vec3
    const next = good(
      zoomAt(p, p === pose ? perspective(0.5) : orthographic(4), pixel, size, {
        normal: [0, 0, 1],
        point: target,
      }),
    )
    const hit = good(project(next, point, ...size))
    near(hit.x, pixel[0])
    near(hit.y, pixel[1])
  }
  error(
    zoomAt(orth, orthographic(5), [2, 3], [10, 10], { normal: [0, 1, 0], point: target }),
    'projection',
  )
})
test('P2-A · mount composition, lens units and continuous focus', () => {
  const lens = good(physicalLens(24, 50))
  assert.equal(lens.kind, 'perspective')
  error(physicalLens(24, 50, 1), 'projection')
  near(good(focusDistance(2, 4, 0.5)), 8 / 3)
  near(good(blurDiameter(50, 1.4, 4, 4)), 0)
  assert.ok(good(blurDiameter(50, 1.4, 4, 2)) > 0)
  const parent = { position: [1, 2, 3] as const, rotation: good(lookAt([0, 0, 0], [1, 0, 0])) }
  const attached = attach(parent, { position: [0, 0, -4], rotation: pose.rotation })
  near(attached.position[0], 5)
  near(attached.position[2], 3)
  const camera = good(
    evaluate(
      { mode: 'mount', lens: pose.lens },
      { target: parent.position, rotation: parent.rotation, generation: 1 },
      input,
    ),
  )
  near(camera.base.position[0], -2)
  for (const point of [
    [0, 1, 0],
    [0, -1, 0],
    [0, 0, 1],
    [1, 0, 0],
    [-1, 1, 1],
  ] as Vec3[]) {
    const p = good(project({ ...pose, rotation: good(lookAt(pose.position, point)) }, point, 500, 500))
    near(p.x, 250)
    near(p.y, 250)
  }
})
test('P2-A · replay keeps state local, consumes mouse and stick once and honours generation', () => {
  const plan = rig({ mode: 'orbit', lens: pose.lens, damping: 0, scope: 'v' })
  const observation = { target, generation: 1 }
  const first = good(
    evaluate(plan, observation, { ...input, mouseRad: [0.4, 0.1], stickRadPerS: [1, 0] }),
  )
  near(first.state.yaw, 0.4 + 1 / 120)
  const duplicate = good(evaluate(plan, observation, { ...input, mouseRad: [0.4, 0.1] }, first.state))
  assert.deepEqual(duplicate.base, first.base)
  error(evaluate(plan, observation, { ...input, seq: 0 }, first.state), 'stale')
  const fresh = good(evaluate(plan, { ...observation, generation: 2 }, input, first.state))
  assert.equal(fresh.state.yaw, 0)
  const other = good(evaluate(rig(plan, { scope: 'edit' }), observation, input, first.state))
  assert.equal(other.state.yaw, 0)
  const polyline = good(cubicRail([0, 0, 3], [2, 4, 3], [6, 4, 3], [8, 0, 3]))
  assert.ok(polyline.length > 10)
  const rail = good(
    evaluate(rig(plan, { mode: 'rail', rail: polyline }), observation, { ...input, progress: 0.5 }),
  )
  near(rail.base.position[0], 4)
  near(rail.base.position[1], 3)
  near(
    good(
      railPoint(
        [
          [0, 0, 0],
          [1, 0, 0],
          [4, 0, 0],
        ],
        0.5,
      ),
    )[0],
    2,
  )
  error(
    railPoint(
      [
        [0, 0, 0],
        [0, 0, 0],
      ],
      0.5,
    ),
    'path',
  )
})
test('P2-B · wall between two safe poses rejects both midpoint and swept move', () => {
  const { wallMin, wallMax, eyes, target, clearanceM } = cases['P2-B']
  const box = { min: wallMin, max: wallMax }
  const space = { boxes: [box] }
  const options = { aspect: 1, clearanceM, fallback: false }
  const [left, right] = eyes.map((eye: Vec3) => ({
    ...pose,
    position: eye,
    rotation: good(lookAt(eye, target)),
  }))
  for (const p of [left, right]) good(solve(p, target, space, options))
  const mid = good(blend(left, right, 0.5))
  assert.equal(intersects(eyes[0], eyes[1], box), true)
  error(solve(mid, target, space, options), 'occluded')
  error(solve(right, target, space, { ...options, previous: left }), 'occluded')
  error(solve(left, target, undefined, options), 'unknownSpace')
  error(solve(left, target, { boxes: [], stale: true }, options), 'unknownSpace')
  error(
    solve(left, target, { boxes: [], bounds: { min: [-1, -1, -1], max: [1, 1, 1] } }, options),
    'unknownSpace',
  )
  error(
    evaluate({ mode: 'follow', lens: pose.lens, requireSpace: true }, { target, generation: 1 }, input),
    'unknownSpace',
  )
})
test('P2-B · post-shake safety reduces amplitude without changing aim', () => {
  const space = { boxes: [{ min: [0.42, -1, -1], max: [3, 1, 1] } as const] }
  const options = { aspect: 1, clearanceM: 0.2 }
  const baseline = good(solve(pose, target, space, options))
  const candidate = good(solve(pose, target, space, { ...options, shake: [0.15, 0, 0] }))
  assert.equal(candidate.shakeScale, 0.5)
  assert.deepEqual(candidate.base, baseline.base)
  near(candidate.display.position[0], 0.075)
  const closeWall = { min: [0.049, 0.049, -0.1], max: [0.1, 0.1, -0.09] } as const
  error(
    solve(pose, target, { boxes: [closeWall] }, { aspect: 1, clearanceM: 0, fallback: false }),
    'occluded',
  )
})
test('P2-B · a single intervening height sample, missing cell and moving box stay distinguishable', () => {
  const field = {
    origin: [-2, -10] as const,
    size: 1,
    columns: 5,
    rows: 13,
    heights: Array<number | null>(65).fill(-2),
  }
  const check = () => solve(pose, target, { boxes: [], field }, { aspect: 1, fallback: false })
  good(check())
  field.heights[32] = 1
  error(check(), 'occluded')
  field.heights[32] = null
  error(check(), 'unknownSpace')
  const moving = {
    min: [-2, 0, -3],
    max: [-1, 1, -2],
    next: { min: [1, 0, -3], max: [2, 1, -2] },
  } as const
  error(solve(pose, target, { boxes: [moving] }, { aspect: 1, fallback: false }), 'occluded')
})
test('P2-B · display-to-display sweep rejects a wall that both base poses avoid', () => {
  const wall = { min: [-0.1, -1, -0.1], max: [0.1, 1, 0.1] } as const
  const base = { ...pose, position: [1, 0, 0] as const }
  const previousDisplay = { ...pose, position: [-1, 0, 0] as const }
  const options = { aspect: 1, previous: base, fallback: false }
  good(solve(base, target, { boxes: [wall] }, options))
  error(solve(base, target, { boxes: [wall] }, { ...options, previousDisplay }), 'occluded')
})
