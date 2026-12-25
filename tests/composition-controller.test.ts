import assert from 'node:assert/strict'
import test from 'node:test'
import { parse, stringify } from 'yaml'
import { point, space } from '../packages/engine/src/field'
import { convert, quantity, sum } from '../packages/engine/src/units'
import { err, issue, type Result, type SourcePath } from '../packages/engine/src/result'
import {
  controller,
  controllerResult,
  compileController,
  compileControllerResult,
  slide,
  stop,
  obstacles,
  block,
  post,
  enclosure,
  removeObstacle,
  replaceObstacle,
} from '../packages/engine/src/physics'

const deck = space('Deck', 'm')
const p = (x: number, z: number) => point(deck, x, z)
const m = (n: number) => quantity('m', n)
function take<T>(r: Result<T>) {
  if (!r.ok) assert.fail(JSON.stringify(r.error))
  return r.value
}
function problem(r: Result<unknown>, code: string, path: SourcePath) {
  if (r.ok) assert.fail('expected ' + code)
  assert.equal(r.error.code, code, JSON.stringify(r.error))
  assert.deepEqual(r.error.path, path)
  assert.deepEqual(JSON.parse(JSON.stringify(r)), r)
  return r.error
}
function near(x: number, y: number, tol = 2e-12) {
  assert.ok(Math.abs(x - y) <= tol, x + ' ≠ ' + y)
}
const rail = enclosure('rail', p(-7, 0), p(1.5, 46.5))
const pipe = block('pipe', p(-0.4, 9), p(1.1, 9))
const tank = post('tank', p(-4, 14), m(1))
const obstacleSet = obstacles(rail, obstacles(pipe, tank))
const crew = controller('Visitor', deck, convert(quantity('cm', 26), 'm'), slide(), obstacleSet)

test('a small diagonal grazes a corner although neither endpoint overlaps it', () => {
  const c = controller('Pump', deck, m(0.26), slide(), block('pump', p(0, 6), p(1, 7)))
  const map = compileController(c)
  const r = (0.26 - 0.0002) * Math.SQRT1_2,
    half = 0.021 * Math.SQRT1_2
  const from = p(-r + half, 6 - r - half),
    to = p(-r - half, 6 - r + half)
  assert.equal(take(map.open(from)), true)
  assert.equal(take(map.open(to)), true)
  assert.equal(take(map.open(p(-r, 6 - r))), false)
  const fraction = (0.021 - Math.sqrt(0.26 ** 2 - 0.2598 ** 2)) / 0.042
  for (const [a, b] of [
    [from, to],
    [to, from],
  ]) {
    const hit = take(map.cast(a, b))
    assert.ok(hit)
    near(hit.fraction, fraction)
    near(Math.hypot(hit.position.x, hit.position.z - 6), 0.26)
    const [contact] = hit.contacts
    assert.equal(contact.id, 'pump')
    near(contact.point.x, 0)
    near(contact.point.z, 6)
    const moved = take(map.move(a, b))
    assert.equal(moved.state, 'slid')
    assert.equal(moved.legs.length, 2)
    assert.deepEqual(moved.legs[0].hit, hit)
    assert.equal(take(map.open(moved.position)), true)
    assert.ok(moved.distance <= 0.042 + 1e-12)
    assert.notDeepEqual(moved.position, b)
  }
})

test('closed boundaries, zero thickness and tangency do not trap a departing disc', () => {
  const deckPlan = compileController(crew)
  const start = p(0.5, 2),
    goal = p(0.5, 44)
  const hit = take(deckPlan.cast(start, goal))
  assert.ok(hit)
  assert.deepEqual(hit.contacts[0].normal, [0, -1])
  assert.deepEqual(hit.contacts[0].point, p(0.5, 9))
  near(hit.fraction, (9 - 0.26 - 2) / 42)
  const stopAt = take(deckPlan.move(start, goal))
  assert.equal(stopAt.state, 'blocked')
  assert.deepEqual(stopAt.position, p(0.5, 8.74))
  assert.equal(take(deckPlan.open(stopAt.position)), true)
  assert.equal(take(deckPlan.cast(stopAt.position, p(0, 8.74))), null)
  assert.equal(take(deckPlan.cast(stopAt.position, start)), null)
  const parallel = take(deckPlan.move(stopAt.position, p(-0.2, 10)))
  near(parallel.position.x, -0.2)
  near(parallel.position.z, 8.74)
  assert.equal(parallel.legs[0].hit?.fraction, 0)
  const still = take(deckPlan.move(start, start))
  assert.deepEqual(still, { position: start, distance: 0, state: 'arrived', legs: [] })
  const long = take(deckPlan.move(p(-1.7, 1.62), p(-1.7, 1e7)))
  assert.deepEqual(long.position, p(-1.7, 46.24))
  assert.equal(long.legs.length, 1)
})

test('one curved obstacle supplies outward normals and a stable contact even on an endpoint', () => {
  const plan = compileController(controller('Player', deck, m(0.25), stop(), tank))
  assert.equal(take(plan.cast(p(-6, 15.25), p(2, 15.25))), null)
  const tangent = take(plan.move(p(-6, 15.25), p(2, 15.25)))
  assert.equal(tangent.state, 'arrived')
  const atEnd = take(plan.cast(p(-6, 14), p(-5.25, 14)))
  assert.ok(atEnd)
  assert.equal(atEnd.fraction, 1)
  assert.deepEqual(atEnd.contacts[0].point, p(-5, 14))
  assert.deepEqual(atEnd.contacts[0].normal, [-1, 0])
  const travel = take(plan.move(p(-6, 14.75), p(2, 14.75)))
  near(travel.position.x, -5)
  near(travel.position.z, 14.75)
  assert.equal(travel.state, 'blocked')
  assert.deepEqual(travel.legs[0].hit?.contacts[0].source, ['parts', 0])
})

test('face sliding, simultaneous corners and stable ordering are independent of declaration order', () => {
  const left = block('West', p(0, -10), p(0, 10)),
    top = block('North', p(-10, 0), p(10, 0))
  for (const order of [
    [left, top],
    [top, left],
  ]) {
    const plan = compileController(controller('Hero', deck, m(0.5), slide(), order))
    const glancing = take(plan.move(p(-1, -8), p(3, -4)))
    assert.equal(glancing.state, 'slid')
    assert.deepEqual(glancing.position, p(-0.5, -4))
    near(glancing.distance, Math.hypot(0.5, 0.5) + 3.5)
    const both = take(plan.move(p(-2, -2), p(3, 3)))
    assert.equal(both.state, 'blocked')
    assert.deepEqual(both.position, p(-0.5, -0.5))
    assert.deepEqual(
      both.legs[0].hit?.contacts.map((c) => c.id),
      ['North', 'West'],
    )
    assert.equal(both.legs.length, 1)
    const sequential = take(plan.move(p(-1, -6), p(2, 2)))
    assert.equal(sequential.state, 'blocked')
    assert.deepEqual(sequential.position, both.position)
    assert.equal(sequential.legs.length, 2)
  }
})

test('the controller is portable, validates the edited scene and never mutates a query', () => {
  const doc = controller(
    'New',
    deck,
    sum(m(0.1), m(0.16)),
    stop(),
    obstacleSet,
    removeObstacle('tank'),
    replaceObstacle(block('pipe', p(-1, 5), p(1, 6))),
  )
  for (const source of [doc, JSON.parse(JSON.stringify(doc)), parse(stringify(doc))]) {
    const plan = take(compileControllerResult(source))
    assert.deepEqual(
      plan.steps.map((s) => s.kind),
      ['add', 'add', 'add', 'remove', 'replace'],
    )
    assert.equal(take(plan.open(p(-4, 14))), true)
    const start = p(0, 1),
      goal = p(0.6, 11)
    const move = take(plan.move(start, goal))
    assert.equal(move.legs[0].hit?.contacts[0].id, 'pipe')
    assert.deepEqual(move.legs[0].hit?.contacts[0].source, ['parts', 2, 'obstacle'])
    assert.equal(move.state, 'blocked')
    near(move.position.z, 4.74)
    assert.deepEqual(JSON.parse(JSON.stringify(move)), move)
    assert.equal(Object.isFrozen(start), false)
    assert.equal(Object.isFrozen(move.position), true)
    assert.equal(Object.isFrozen(plan.ir), true)
    assert.deepEqual(take(plan.move(start, goal)), move)
  }
})

test('configuration and request errors keep separate origins and allow the next movement', () => {
  const bad = issue('asset.bounds', { phase: 'effect' })
  assert.deepEqual(controllerResult('Old', deck, m(0.5), stop(), err(bad)), err(bad))
  problem(compileControllerResult({ ...crew, radius: m(0) }), 'controller.radius', ['radius'])
  problem(compileControllerResult({ ...crew, radius: quantity('cm', 2) }), 'unit.mismatch', [
    'radius',
    'unit',
  ])
  problem(compileControllerResult({ ...crew, parts: [pipe, pipe] }), 'controller.duplicate', [
    'parts',
    1,
    'id',
  ])
  problem(compileControllerResult({ ...crew, parts: [removeObstacle('ghost')] }), 'controller.unknown', [
    'parts',
    0,
    'id',
  ])
  problem(
    compileControllerResult({ ...crew, parts: [block('cross', p(1, 0), p(0, 0))] }),
    'controller.bounds',
    ['parts', 0, 'max', 'x'],
  )
  problem(
    compileControllerResult({ ...crew, parts: [enclosure('tiny', p(0, 0), p(1, 0.5))] }),
    'controller.clearance',
    ['parts', 0, 'max', 'z'],
  )
  problem(
    compileControllerResult({ ...crew, parts: [{ ...tank, radius: m(-1) }] }),
    'controller.radius',
    ['parts', 0, 'radius'],
  )
  const wrong = point(space('Garage', 'm'), 0, 0)
  problem(compileControllerResult({ ...crew, parts: [{ ...tank, center: wrong }] }), 'field.space', [
    'parts',
    0,
    'center',
    'space',
    'id',
  ])
  const plan = compileController(crew)
  const overlap = problem(plan.move(p(-4, 14), p(0, 0)), 'controller.overlap', ['from'])
  assert.equal(overlap.kind, 'rejection')
  assert.deepEqual(overlap.context, {
    id: 'tank',
    source: ['parts', 0, 'parts', 1, 'parts', 1],
    committed: false,
  })
  assert.equal(take(plan.open(p(-4, 14))), false)
  problem(plan.cast(p(0, 3), p(NaN, 3)), 'schema.invalid', ['to', 'x'])
  problem(plan.move(p(0, 3), wrong as unknown as ReturnType<typeof p>), 'field.space', [
    'to',
    'space',
    'id',
  ])
  assert.equal(take(plan.move(p(0, 3), p(0, 4))).state, 'arrived')
})

test('an offset on the other axis must not mask a penetrating start or a thin wall', () => {
  for (const z of [0, 1e10, -1e10]) {
    const wall = block('thin', p(0, z - 1), p(0.001, z + 1))
    const plan = compileController(controller('Large', deck, m(0.25), slide(), wall))
    const embedded = p(-0.249999, z)
    assert.equal(take(plan.open(embedded)), false)
    problem(plan.move(embedded, p(0.5, z)), 'controller.overlap', ['from'])
    assert.equal(take(plan.open(p(-0.25, z))), true)
    const hit = take(plan.cast(p(-0.250001, z), p(0.5, z)))
    assert.equal(hit?.position.x, -0.25)
    const bound = compileController(
      controller('Deck', deck, m(0.25), slide(), enclosure('outer', p(-0.5, z - 1), p(0.5, z + 1))),
    )
    assert.equal(take(bound.open(p(0.250001, z))), false)
  }
})

test('distinct walls along a long cast are not simultaneous just because their times are close', () => {
  for (const gap of [4e-5, 1e-8]) {
    const plan = compileController(
      controller(
        'Crate',
        deck,
        m(0.25),
        stop(),
        block('A', p(gap, -1), p(gap, 1)),
        block('B', p(0, -1), p(0, 1)),
      ),
    )
    const hit = take(plan.cast(p(-1e10, 0), p(1e10, 0)))
    assert.ok(hit)
    assert.deepEqual(
      hit.contacts.map((v) => v.id),
      ['B'],
    )
    assert.equal(hit.position.x, -0.25)
    assert.equal(take(plan.open(hit.position)), true)
  }
})

test('a distant origin does not erase the local direction of a grazing collision', () => {
  const plan = compileController(
    controller('Crate', deck, m(0.25), stop(), post('column', p(0, 0), m(0.25))),
  )
  const z = 0.5 - 1e-9
  const hit = take(plan.cast(p(-1e10, z), p(1e10, z)))
  assert.ok(hit)
  near(hit.position.x, -Math.sqrt((0.5 - z) * (0.5 + z)))
  near(hit.position.z, z)
  assert.equal(take(plan.open(hit.position)), true)
})

test('only redirected legs consume the sliding budget, exhaustion stops at the last contact', () => {
  const lane = obstacles(block('wall', p(0, -5), p(0, 5)), post('post', p(-0.2, 2), m(0.3)))
  const path = (n: number) =>
    take(compileController(controller('Visitor', deck, m(0.5), slide(n), lane)).move(p(-1, -3), p(1, 3)))
  const limited = path(1)
  assert.equal(limited.state, 'limit')
  assert.equal(limited.legs.length, 2)
  assert.deepEqual(
    limited.legs.map((l) => l.hit?.contacts[0].id),
    ['wall', 'post'],
  )
  const full = path(2)
  assert.equal(full.state, 'slid')
  assert.deepEqual(full.legs.slice(0, 2), limited.legs)
  assert.ok(full.position.x < limited.position.x)
})

test('long diagonal motion meets both faces of a corner at the same world point', () => {
  const east = block('East', p(0, -2), p(0, 2)),
    north = block('North', p(-2, 0), p(2, 0))
  for (const r of [0.1, 0.25, 0.3, 0.45, 0.900001]) {
    const plan = compileController(controller('Walk', deck, m(r), slide(), north, east))
    const path = take(plan.move(p(-1e10, -1e10), p(1e10, 1e10)))
    assert.equal(path.state, 'blocked', String(r))
    assert.deepEqual(path.position, p(-r, -r))
    assert.equal(path.legs.length, 1)
    assert.deepEqual(
      path.legs[0].hit?.contacts.map((c) => c.id),
      ['East', 'North'],
    )
  }
})

test('rounded positions are legal starts even with subnormal metre values', () => {
  const s = 1e-310
  const plan = compileController(
    controller(
      'Walk',
      deck,
      m(0.26 * s),
      slide(),
      post('Rock', p(-0.5 * s, -1.8 * s), m(0.81 * s)),
      block('Step', p(-3 * s, 0), p(-1 * s, 3 * s)),
    ),
  )
  const path = take(
    plan.move(p(1.14e-310, -1.04369951132683e-310), p(-5.8602076771203e-310, -1.1487509170546e-311)),
  )
  assert.equal(path.legs.length, 3)
  for (const leg of path.legs) assert.ok(take(plan.open(leg.to)))
  problem(
    compileControllerResult(controller('TooSmall', deck, m(Number.MIN_VALUE), stop())),
    'controller.precision',
    ['radius'],
  )
})

test('distinct parallel faces must stay distinct after translating the scene', () => {
  const x = 1e10
  for (const gap of [4e-5, 1e-5, 2e-6]) {
    const map = compileController(
      controller(
        'Corridor',
        deck,
        m(0.25),
        slide(),
        block('A', p(x, 0), p(x, 10)),
        block('B', p(x + gap, 0), p(x + gap, 10)),
      ),
    )
    for (const [from, to, id] of [
      [-1e10, 2e10, 'A'],
      [2e10, -1e10, 'B'],
    ] as const) {
      const result = take(map.move(p(from, 4), p(to, 4)))
      assert.deepEqual(
        result.legs[0].hit?.contacts.map((c) => c.id),
        [id],
      )
      assert.equal(take(map.open(result.position)), true)
    }
  }
})

test('a rounded contact time of one need not mean the requested position was reachable', () => {
  const map = compileController(
    controller('Steps', deck, m(0.25), stop(), block('Gate', p(0, 0), p(0, 4))),
  )
  const path = take(map.move(p(-1e10, 1), p(-0.25 + 1e-8, 1)))
  assert.equal(path.state, 'blocked')
  assert.deepEqual(path.position, p(-0.25, 1))
  assert.equal(take(map.move(p(-1e10, 1), p(-0.25, 1))).state, 'arrived')
  assert.equal(take(map.cast(p(-1e10, 1), p(-0.25 - 1e-8, 1))), null)
})

test('enclosures constrain the same centre after all edits, even in an exactly fitting passage', () => {
  const left = enclosure('Port', p(0, 0), p(3, 4)),
    right = enclosure('Starboard', p(2, 0), p(6, 4))
  const walk = controller('Lane', deck, m(0.5), slide(), obstacles(left, right))
  const plan = compileController(walk)
  const move = take(plan.move(p(2.5, 1), p(3.5, 2)))
  assert.equal(move.state, 'slid')
  assert.deepEqual(move.position, p(2.5, 2))
  const bad = replaceObstacle(enclosure('Starboard', p(2.1, 0), p(6, 4)))
  const trimmed = { ...walk, parts: [...walk.parts, bad] }
  const error = problem(compileControllerResult(trimmed), 'controller.clearance', [
    'parts',
    1,
    'obstacle',
    'min',
    'x',
  ])
  assert.equal(error.context.against, 'Port')
  assert.equal(
    compileControllerResult({ ...trimmed, parts: [...trimmed.parts, removeObstacle('Port')] }).ok,
    true,
  )
})

test('query failures neither evaluate accessors nor change the next contact', () => {
  const plan = compileController(crew)
  let reads = 0
  const bad = {
    space: deck,
    x: 0,
    get z() {
      reads++
      return 2
    },
  }
  const invalid = plan.move(bad, p(0, 10))
  assert.equal(invalid.ok, false)
  assert.deepEqual(JSON.parse(JSON.stringify(invalid)), invalid)
  assert.equal(reads, 0)
  problem(plan.move(p(0, 1), p(1e13, 1)), 'controller.extent', ['to', 'x'])
  const tiny = compileController(controller('Small', deck, m(1e-8), stop()))
  problem(tiny.open(p(1e10, 0)), 'controller.precision', ['x'])
  assert.equal(take(plan.cast(p(0, 2), p(0, 14)))?.contacts[0].id, 'pipe')
})
