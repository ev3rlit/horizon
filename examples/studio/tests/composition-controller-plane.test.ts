import assert from 'node:assert/strict'
import test from 'node:test'
import {
  controller,
  stop,
  enclosure,
  block,
  post,
  point,
  space,
} from '../../../packages/engine/src/physics'
import { quantity } from '../../../packages/engine/src/units'
import { reviewer } from '../../../packages/engine/src/review'
import { controllerPlane, initialRoute, type Spot } from '../app/controller-plane'
const deck = space('Deck', 'm')
const at = (x: number, z: number) => point(deck, x, z)
const metres = (v: number) => quantity('m', v)
function report(data: unknown) {
  const r = reviewer().validate({ name: 'deck.json', text: JSON.stringify(data), format: 'json' })
  if (!r.ok || !r.controller) assert.fail(JSON.stringify(r))
  return r.controller
}
test('a map uses a common ruler for X and Z and inverts clicks even after shifting the origin', () => {
  for (const n of [0, 1e10, -1e10]) {
    const map = report(
      controller(
        'Long',
        deck,
        metres(0.25),
        stop(),
        enclosure('Deck', at(n - 7, 0), at(n + 1, 46)),
        post('Drum', at(n - 0.75, 4), metres(2)),
        block('Pipe', at(n - 6, 11), at(n - 5, 11)),
      ),
    )
    const start = initialRoute(map)
    const marks = [
      at(n - 7, 0),
      at(n + 1.25, 4),
      at(n - 5, 11),
      at(n - 6, 11),
      at(n + 1, 46),
      at(n - 12, 48),
      ...start,
    ]
    const view = controllerPlane(map, [marks[5]])
    for (const p of marks) {
      const spot = view.screen(p)
      assert.ok(spot.x >= 10 && spot.x <= view.width - 10 && spot.z >= 10 && spot.z <= view.height - 10)
      const projected = view.world(spot)
      assert.ok(Math.abs(projected.x - p.x) < 1e-12)
      assert.ok(Math.abs(projected.z - p.z) < 1e-12)
    }
    const a = view.screen(at(n, 0)),
      b = view.screen(at(n + 1, 1))
    assert.ok(Math.abs(b.x - a.x - (b.z - a.z)) < 1e-12)
    assert.ok(Math.abs(view.size(1) - (b.z - a.z)) < 1e-12)
  }
})
test('an empty map, a zero-area post projection and very small units still have a usable view', () => {
  for (const r of [1, 0.1, 1e-200, 1e-310, 100 * Number.MIN_VALUE]) {
    for (const parts of [[], [block('Post', at(0, 0), at(0, 0))]]) {
      const map = report(controller('Small', deck, metres(r), stop(), parts))
      const [from, to] = initialRoute(map)
      const view = controllerPlane(map, [from, to])
      const projected: Spot = view.screen(from)
      assert.ok(Number.isFinite(projected.x) && Number.isFinite(projected.z))
      assert.ok(view.screen(to).x > projected.x)
      assert.ok(view.size(r) > 0)
    }
  }
})
