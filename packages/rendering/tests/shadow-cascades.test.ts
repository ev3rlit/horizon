import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  coveredSphere,
  fitWindow,
  lightAxes,
  sliceSphere,
  splitDistances,
  touchesWindow,
  windowMatrix,
  windowPlanes,
  type CascadeSettings,
  type Window,
} from '../src/features/shadow/cascades'
import { cross, dot, normalize, transform } from '../src/scene/math'
import type { Vec3 } from '../src/scene/types'

const settings: CascadeSettings = {
  count: 4,
  distance: 300,
  distribution: 1,
  nearest: 8,
  resolution: 1024,
  blend: 0.1,
  margin: 0.1,
  reach: 500,
}
/** Equal in every run. */
function random(seed: number) {
  let state = seed
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state / 2 ** 32
  }
}
const direction = (next: () => number): Vec3 =>
  normalize([next() - 0.5, next() - 0.5, next() - 0.5], [0, 0, 1])
const place = (window: Window, origin: Vec3, p: Vec3) =>
  transform(windowMatrix(window, origin), [p[0] - origin[0], p[1] - origin[1], p[2] - origin[2], 1])

test('cascades end at growing distances, the last one where the shadows end', () => {
  const splits = splitDistances(settings)
  assert.equal(splits[0], 8)
  assert.ok(Math.abs(splits[3] - 300) < 1e-9)
  assert.ok(Math.abs(splits[1] / splits[0] - splits[2] / splits[1]) < 1e-9)
  assert.deepEqual(splitDistances({ ...settings, distribution: 0, distance: 32 }), [8, 16, 24, 32])
  assert.deepEqual(splitDistances({ ...settings, count: 1 }), [300])
})

test('the sphere of a slice contains its corners and no smaller one does', () => {
  const camera = { position: [5, 6, 7] as Vec3, forward: [0, 0, -1] as Vec3 }
  for (const [diagonal, near, far] of [
    [0.3, 1, 10],
    [0.3, 4, 10],
    [1.1, 1, 10],
    [0.6, 40, 100],
  ]) {
    const { center, radius } = sliceSphere(camera, diagonal, near, far)
    const away = [near, far].map((z) => Math.hypot(diagonal * z, center[2] - (7 - z)))
    assert.ok(Math.max(...away) <= radius * (1 + 1e-12), `${away} ${radius}`)
    // Moving the centre either way pushes one of the corners out.
    for (const shift of [-1e-3, 1e-3]) {
      const moved = [near, far].map((z) => Math.hypot(diagonal * z, center[2] + shift - (7 - z)))
      assert.ok(Math.max(...moved) >= radius - 1e-9)
    }
  }
})

test('all windows of a cascade share one grid of texels, however the camera moves and turns', () => {
  const next = random(7)
  const axes = lightAxes([0.4, 0.5, 0.3])
  const fixed: Vec3 = [1.2345, 0.5, -3.21]
  // A long way from the origin, where 32-bit numbers would have steps of several texels.
  for (const far of [0, 2e6]) {
    const point: Vec3 = [fixed[0] + far, fixed[1], fixed[2] - far]
    let window: Window | null = null
    let fraction: number[] | null = null
    let moves = 0
    for (let i = 0; i < 300; i++) {
      const position: Vec3 = [point[0] + next() * 6 - 3, next() * 5, point[2] + next() * 6 - 3]
      const sphere = coveredSphere(sliceSphere({ position, forward: direction(next) }, 0.9, 0.1, 8), 0.1)
      const before: Window | null = window
      window = fitWindow(sphere, axes, settings, before)
      if (window !== before) moves++
      const [x, y] = place(window, position, point)
      const texels = [x, y].map((v) => ((v * 0.5 + 0.5) * settings.resolution) % 1)
      fraction ??= texels
      for (const k of [0, 1]) {
        const apart = Math.abs(texels[k] - fraction[k])
        assert.ok(Math.min(apart, 1 - apart) < 1e-4, `${i}: ${texels} ${fraction}`)
      }
    }
    assert.ok(moves > 20)
  }
})

test('a window covers its sphere and stays where it is while it does', () => {
  const axes = lightAxes([0.2, 0.9, -0.1])
  const radius = coveredSphere({ center: [0, 0, 0], radius: 10 }, 0.1).radius
  let window = fitWindow({ center: [0, 0, 0], radius }, axes, settings)
  let kept = 0
  for (let i = 1; i <= 2000; i++) {
    const center: Vec3 = [i * 0.01, 0, i * 0.02]
    const now = fitWindow({ center, radius }, axes, settings, window)
    if (now === window) kept++
    window = now
    const [x, y, z] = place(window, center, center)
    const rim = radius / window.half
    assert.ok(Math.abs(x) + rim < 1 && Math.abs(y) + rim < 1, `${i}`)
    assert.ok(z > 0 && z < 1)
  }
  assert.ok(kept > 1900, `${kept}`)
  // Another sun or another zoom needs another map.
  assert.notEqual(fitWindow({ center: [20, 0, 40], radius }, { ...axes }, settings, window), window)
  assert.notEqual(
    fitWindow({ center: [20, 0, 40], radius: radius * 1.1 }, axes, settings, window),
    window,
  )
})

test('depth is reversed and grows towards the sun', () => {
  const toward = normalize([0.3, 0.6, 0.2])
  const window = fitWindow({ center: [0, 0, 0], radius: 10 }, lightAxes(toward), settings)
  const low = place(window, [0, 0, 0], [0, 0, 0])[2]
  const high = place(window, [0, 0, 0], [toward[0] * 100, toward[1] * 100, toward[2] * 100])[2]
  assert.ok(high > low && Math.abs((high - low) * (window.above + window.below) - 100) < 1e-9)
})

test('axes are perpendicular for every direction, also straight up', () => {
  const next = random(3)
  for (const toward of [
    [0, 1, 0] as Vec3,
    [0, -1, 0] as Vec3,
    ...Array.from({ length: 50 }, () => direction(next)),
  ]) {
    const { right, up, toward: z } = lightAxes(toward)
    for (const [a, b] of [
      [right, up],
      [up, z],
      [right, z],
    ])
      assert.ok(Math.abs(dot(a, b)) < 1e-12)
    assert.ok(dot(cross(right, up), z) > 0.999999)
  }
})

test('planes and changes find every caster that can shade a window', () => {
  const next = random(11)
  const window = fitWindow({ center: [3, 2, 1], radius: 10 }, lightAxes([0.5, 0.4, 0.2]), settings)
  const origin: Vec3 = [1, 2, 3]
  const planes = windowPlanes(window, origin)
  let shading = 0
  for (let i = 0; i < 4000; i++) {
    const p: Vec3 = [next() * 80 - 40, next() * 80 - 40, next() * 80 - 40]
    const [x, y, z] = place(window, origin, p)
    const inside = Math.abs(x) <= 1 && Math.abs(y) <= 1 && z >= 0
    if (inside) shading++
    const passed = planes.every(
      ([a, b, c, d]) =>
        a * (p[0] - origin[0]) + b * (p[1] - origin[1]) + c * (p[2] - origin[2]) + d >= -1e-9,
    )
    assert.equal(passed, inside)
    assert.equal(touchesWindow(window, p, 0), inside)
  }
  assert.ok(shading > 100)
  // From far towards the sun it still counts, and from below it does not.
  const { toward } = window.axes
  const along = (t: number): Vec3 => [3 + toward[0] * t, 2 + toward[1] * t, 1 + toward[2] * t]
  assert.ok(touchesWindow(window, along(5000), 1))
  assert.ok(!touchesWindow(window, along(-5000), 1))
  assert.ok(touchesWindow(window, along(-5000), Infinity))
})

test('no point that the last cascade has to show lies below its map', () => {
  const next = random(5)
  const [near, far] = [90, settings.distance]
  let window: Window | null = null
  let lowest = Infinity
  for (let i = 0; i < 4000; i++) {
    const axes = window && i % 50 ? window.axes : lightAxes(direction(next))
    const position: Vec3 = [next() * 40, next() * 40, next() * 40]
    const forward = direction(next)
    const { radius, center } = coveredSphere(sliceSphere({ position, forward }, 0.9, near, far), 0.1)
    window = fitWindow({ center, radius }, axes, settings, window)
    // Any point on the screen up to the end of the shadows.
    const { right, up } = lightAxes(forward)
    const [a, b, z] = [next() * 1.2 - 0.6, next() * 1.2 - 0.6, near + next() * (far - near)]
    const p = position.map((v, k) => v + (forward[k] + right[k] * a + up[k] * b) * z) as unknown as Vec3
    if (Math.hypot(p[0] - position[0], p[1] - position[1], p[2] - position[2]) > far) continue
    // In radii above the bottom, as the shader counts it. It fades from `blend` down.
    const depth = place(window, position, p)[2] * (window.above + window.below)
    lowest = Math.min(lowest, depth / radius)
  }
  assert.ok(lowest > settings.blend, `${lowest}`)
})
