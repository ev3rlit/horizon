import assert from 'node:assert/strict'
import test from 'node:test'
import { Box2, Vector2 } from 'three'
import {
  block,
  post,
  controller,
  compileController,
  slide,
  point,
  space,
  type Obstacle,
  type Point,
} from '../packages/engine/src/physics'
import { quantity } from '../packages/engine/src/units'
import type { Result } from '../packages/engine/src/result'

const map = space('Survey', 'm')
const pos = (x: number, z: number) => point(map, x, z)
const radius = 0.26
const m = (n: number) => quantity('m', n)
type Geometry = { id: string; clearance: (p: Vector2) => number }
function take<T>(r: Result<T>) {
  if (!r.ok) assert.fail(JSON.stringify(r.error))
  return r.value
}

// Independent reference. Distance to a convex set along the segment is
// convex. Minimise that scalar using Three.js distance queries, then
// bisect the first entry. No casts, offset primitives or spatial index.
function reference(body: Geometry, a: Point, b: Point) {
  const start = new Vector2(a.x, a.z),
    end = new Vector2(b.x, b.z),
    v = new Vector2()
  const f = (t: number) => body.clearance(v.lerpVectors(start, end, t)) - radius
  let lo = 0,
    hi = 1
  for (let n = 0; n < 74; n++) {
    const u = (2 * lo + hi) / 3,
      w = (lo + 2 * hi) / 3
    if (f(u) < f(w)) hi = w
    else lo = u
  }
  const minimum = f(hi)
  if (minimum >= -1e-10) return { minimum, at: Infinity }
  lo = 0
  for (let n = 0; n < 55; n++) {
    const mid = (lo + hi) / 2
    if (f(mid) < 0) hi = mid
    else lo = mid
  }
  return { minimum, at: hi }
}

test('first hit and every redirected leg agree with an independent minimum-distance search', () => {
  let seed = 0x32d3024
  const rng = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32
  const coord = () => (rng() - 0.5) * 36
  let hits = 0,
    legs = 0,
    limits = 0
  for (let i = 0; i < 32; i++) {
    const bodies: Obstacle<typeof map>[] = []
    const shapes: Geometry[] = []
    for (let j = 0; j < 24; j++) {
      const id = 'Object' + j
      const x = coord(),
        z = coord()
      if (j % 3) {
        const dx = j % 4 === 0 ? 0 : rng() * 2.5,
          dz = j % 5 === 0 ? 0 : rng() * 2.5
        bodies.push(block(id, pos(x, z), pos(x + dx, z + dz)))
        const box = new Box2(new Vector2(x, z), new Vector2(x + dx, z + dz))
        shapes.push({ id, clearance: (p) => box.distanceToPoint(p) })
      } else {
        const center = new Vector2(x, z),
          r = 0.1 + rng()
        bodies.push(post(id, pos(x, z), m(r)))
        shapes.push({ id, clearance: (p) => p.distanceTo(center) - r })
      }
    }
    const plan = compileController(controller('Walker', map, m(radius), slide(), bodies))
    let a = pos(-20, -20)
    for (let sample = 0; sample < 64; sample++) {
      // Use fresh starts for the first-hit reference. Walking chains also
      // check that the exact end of a previous slide is a valid next start.
      const b = pos(coord(), coord())
      if (sample % 2 === 0) {
        do a = pos(coord(), coord())
        while (shapes.some((s) => s.clearance(new Vector2(a.x, a.z)) < radius + 0.01))
      }
      let expected = Infinity,
        expectedId = ''
      for (const shape of shapes) {
        const { at } = reference(shape, a, b)
        if (at < expected) {
          expected = at
          expectedId = shape.id
        }
      }
      const actual = take(plan.cast(a, b))
      const message = () => JSON.stringify({ scene: i, sample, a, b, expected, expectedId, actual })
      if (expected === Infinity) {
        if (actual) assert.fail(message())
      } else {
        hits++
        if (
          !actual ||
          actual.contacts[0].id !== expectedId ||
          Math.abs(expected - actual.fraction) > 1e-9
        )
          assert.fail(message())
      }
      const moved = take(plan.move(a, b))
      if (moved.state === 'limit') limits++
      if (!take(plan.open(moved.position))) assert.fail(JSON.stringify({ i, sample, moved }))
      assert.ok(moved.distance <= Math.hypot(b.x - a.x, b.z - a.z) + 1e-10)
      for (const segment of moved.legs) {
        legs++
        for (const shape of shapes) {
          const check = reference(shape, segment.from, segment.to)
          if (check.minimum < -1e-9)
            assert.fail(JSON.stringify({ i, sample, segment, body: shape.id, check }))
        }
      }
      a = moved.position
    }
  }
  assert.equal(limits, 0, 'a tangential departure must not re-enter the same convex obstacle')
  assert.ok(hits > 700)
  assert.ok(legs > 2500)
  console.log({ paths: 2048, hits, legs, limits })
})
