import test from 'node:test'
import assert from 'node:assert/strict'
import { parse, stringify } from 'yaml'
import {
  game,
  entity,
  component,
  ref,
  when,
  event,
  payload,
  set,
  emit,
  seconds,
  every,
  above,
  below,
  equals,
  divide,
  add,
  type Result,
} from '../packages/engine/src/composition'
import { compileDomain, domain, command } from '../packages/engine/src/domains'
import {
  behavior,
  consider,
  selector,
  perform,
  onRejection,
  compileBehavior,
  compileBehaviorResult,
  navigation,
  passage,
  navigate,
  compileNavigation,
  compileNavigationResult,
} from '../packages/engine/src/ai'

const unwrap = <T>(result: Result<T>): T => {
  if (!result.ok) assert.fail(JSON.stringify(result.error))
  return result.value
}
function site(id = 'Drone', guard = false) {
  const body = entity(
    id,
    component('place', 0),
    component('goal', 3),
    component('gate', 1),
    component('wind', 1),
    guard
      ? [
          component('health', 100),
          component('alert', 0),
          when(event('alarm'), set('alert', payload())),
          when(event('injury'), set('health', payload())),
        ]
      : [],
    when(event('fly'), set('place', payload()), emit('step', payload())),
    when(event('seal'), set('gate', 0)),
    when(event('wind'), set('wind', payload())),
    when(event('hold'), emit('stay')),
    when(event('warn'), emit('warning')),
    when(event('turn'), set('goal', payload())),
    when(every(seconds(1)), emit('tick')),
  )
  return compileDomain(
    domain(
      game(body),
      ...[0, 1, 2, 3].map((n) => command('to' + n, 'fly', id, n)),
      command('patrol', 'turn', id, 0),
      command('warn', 'warn', id),
      command('hold', 'hold', id),
    ),
  )
}
const road = navigation(
  navigation(
    passage(0, 1, 'to1'),
    passage(1, 3, 'to3', { cost: ref('wind'), open: above(ref('gate'), 0) }),
  ),
  passage(0, 2, 'to2', { cost: 3 }),
  passage(1, 2, 'to2'),
  passage(2, 3, 'to3', { cost: 2 }),
  passage(3, 0, 'to0'),
  passage(2, 0, 'to0', { cost: 4 }),
)
const patrol = navigate(road, ref('place'), ref('goal'))
const go = selector(patrol, perform('hold'))

test('A plugin-free drone replans at a closed gate using the live ECS graph. Observation alone never moves it', () => {
  const area = site()
  for (const request of [patrol, JSON.parse(JSON.stringify(patrol)), parse(stringify(patrol))]) {
    const route = compileNavigation(request, area, 'Drone')
    const plan = compileBehavior(behavior('Drone', selector(request, perform('hold'))), area)
    assert.deepEqual(
      new Set(plan.reads),
      new Set(['Drone.place', 'Drone.goal', 'Drone.gate', 'Drone.wind']),
    )
    const { run } = area.create()
    const before = run.snapshot()
    assert.deepEqual(unwrap(route.find(run)).waypoints, [0, 1, 3])
    assert.deepEqual(run.snapshot(), before)
    run.send('wind', 6)
    assert.deepEqual(unwrap(route.find(run)).waypoints, [0, 1, 2, 3])
    run.send('wind', 1)
    const bot = plan.connect(run)
    const first = unwrap(bot.step())
    assert.equal(first.receipt.command, 'to1')
    assert.deepEqual(first.routes[0].route?.waypoints, [0, 1, 3])
    assert.equal(first.routes[0].route?.cost, 2)
    run.send('seal')
    const resumed = area.game.restore(JSON.parse(JSON.stringify(run.snapshot())))
    const copy = plan.connect(resumed)
    for (const [i, selected] of ['to2', 'to3', 'hold'].entries()) {
      run.advanceTo(i + 1)
      resumed.advanceTo(i + 1)
      const result = unwrap(bot.step())
      assert.equal(result.receipt.command, selected)
      if (i === 0) assert.deepEqual(result.routes[0].route?.waypoints, [1, 2, 3])
      assert.deepEqual(unwrap(copy.step()), result)
      assert.deepEqual(resumed.snapshot(), run.snapshot())
    }
    assert.equal(run.read(ref('Drone', 'place')), 3)
    run.send('turn', 0)
    assert.equal(unwrap(bot.step()).receipt.command, 'to0')
    run.send('turn', 3)
    run.send('wind', 6)
    assert.equal(unwrap(route.find(run)).cost, 4)
  }
})

test('The same navigation tree accepts guard priorities. Missing health is located before any movement', () => {
  const decide = selector(
    consider(below(ref('health'), 20), navigate(road, ref('place'), 0)),
    consider(above(ref('alert'), 0), perform('warn')),
    go,
  )
  const invalid = compileBehaviorResult(behavior('Drone', decide), site())
  assert.ok(!invalid.ok)
  assert.deepEqual(invalid.error.path, ['root', 'choices', 0, 'condition', 'left'])
  const domain = site('Guard', true)
  const { run } = domain.create()
  const bot = compileBehavior(behavior('Guard', decide), domain).connect(run)
  assert.equal(unwrap(bot.step()).receipt.command, 'to1')
  run.send('alarm', 1)
  assert.equal(unwrap(bot.step()).receipt.command, 'warn')
  run.send('seal')
  run.send('injury', 10)
  assert.equal(unwrap(bot.step()).receipt.command, 'to2')
  assert.equal(unwrap(bot.step()).receipt.command, 'to3')
  assert.equal(unwrap(bot.step()).receipt.command, 'to0')
})
test('Blocked, invalid and numerically unsound routes keep distinct errors and cannot issue accidental movement', () => {
  const d = site()
  const { run } = d.create()
  const safe = navigate(
    navigation(passage(0, 3, 'to3', { open: equals(ref('gate'), 0), cost: divide(1, ref('wind')) })),
    0,
    3,
  )
  const plan = compileBehavior(
    behavior('Drone', onRejection(safe, 'navigation.unreachable', perform('hold'))),
    d,
  )
  run.send('wind', 0)
  const denied = unwrap(plan.connect(run).step())
  assert.equal(denied.receipt.command, 'hold')
  assert.equal(denied.routes[0].error?.code, 'navigation.unreachable')
  run.send('seal')
  const failed = plan.connect(run).step()
  assert.ok(!failed.ok)
  assert.equal(failed.error.code, 'math.divideByZero')
  assert.deepEqual(failed.error.path, ['root', 'action', 'map', 'passages', 0, 'cost'])
  for (const [path, code] of [
    [navigate(navigation(passage(0, 3, 'to3', { cost: -1 })), 0, 3), 'navigation.cost'],
    [navigate(navigation(passage(0, 3, 'unknown')), 0, 3), 'behavior.command'],
    [navigate(road, 8, 0), 'navigation.waypoint'],
  ] as const) {
    const out = compileNavigationResult(path, d, 'Drone')
    assert.equal(!out.ok && out.error.code, code)
  }
  const negative = compileNavigation(
    navigate(
      navigation(passage(0, 3, 'to3'), passage(1, 2, 'to2', { cost: add(ref('wind'), -1) })),
      0,
      3,
    ),
    d,
    'Drone',
  ).find(run)
  assert.equal(!negative.ok && negative.error.code, 'navigation.cost')
  const over = compileNavigation(
    navigate(
      navigation(
        passage(0, 1, 'to1', { cost: Number.MAX_VALUE }),
        passage(1, 3, 'to3', { cost: Number.MAX_VALUE }),
      ),
      0,
      3,
    ),
    d,
    'Drone',
  ).find(run)
  assert.equal(!over.ok && over.error.code, 'math.nonFinite')
  assert.equal(run.read(ref('Drone', 'place')), 0)
})
test('Zero-cost cycles and equal paths follow declaration order even with sparse waypoint IDs', () => {
  const d = site()
  const map = navigation(
    passage(0, 4000000000, 'to2', { cost: 0 }),
    passage(0, 1, 'to1', { cost: 0 }),
    passage(1, 3, 'to3'),
    passage(4000000000, 3, 'to3'),
    passage(4000000000, 0, 'to0', { cost: 0 }),
  )
  const found = unwrap(compileNavigation(navigate(map, 0, 3), d, 'Drone').find(d.create().run))
  assert.deepEqual(found.waypoints, [0, 4000000000, 3])
  assert.deepEqual(found.commands, ['to2', 'to3'])
  assert.equal(found.cost, 1)
})

test('Every start and goal agrees with all-pairs relaxation on 64 independent directed maps', () => {
  let state = 200134
  const draw = (n: number) => ((state = (Math.imul(state, 1664525) + 1013904223) >>> 0) >>> 8) % n
  const area = site()
  const size = 8
  let blocked = 0,
    reached = 0
  for (let round = 0; round < 64; round++) {
    const cost: number[][] = Array.from({ length: size }, (_, i) =>
      Array.from({ length: size }, (_, j) => (i === j ? 0 : Infinity)),
    )
    // Give isolated positions a name without providing an exit.
    const edges = Array.from({ length: size }, (_, i) => passage(i, i, 'hold', { cost: 0 }))
    for (let n = 0; n < 8 + (round % 24); n++) {
      const a = draw(size),
        b = draw(size),
        price = draw(12)
      edges.push(passage(a, b, 'hold', { cost: price }))
      cost[a][b] = Math.min(cost[a][b], price)
    }
    // This reference uses no queue, predecessor map or engine arithmetic.
    for (let via = 0; via < size; via++)
      for (let a = 0; a < size; a++)
        for (let b = 0; b < size; b++) cost[a][b] = Math.min(cost[a][b], cost[a][via] + cost[via][b])
    const plan = compileNavigation(navigate(navigation(edges), ref('place'), ref('goal')), area, 'Drone')
    for (let a = 0; a < size; a++)
      for (let b = 0; b < size; b++) {
        const path = plan.find({ read: (key) => (key.component === 'place' ? a : b) })
        const sample = 'map ' + round + ' from ' + a + ' to ' + b
        if (cost[a][b] === Infinity) {
          blocked++
          assert.ok(!path.ok, sample)
          assert.equal(path.error.code, 'navigation.unreachable', sample)
          continue
        }
        reached++
        const actual = unwrap(path)
        assert.equal(actual.cost, cost[a][b], sample)
        assert.equal(actual.waypoints[0], a, sample)
        assert.equal(actual.waypoints.at(-1), b, sample)
        assert.equal(new Set(actual.waypoints).size, actual.waypoints.length, sample)
        let total = 0
        for (const [i, index] of actual.passages.entries()) {
          const edge = edges[index]
          assert.equal(edge.from, actual.waypoints[i], sample)
          assert.equal(edge.to, actual.waypoints[i + 1], sample)
          assert.equal(actual.commands[i], edge.command, sample)
          total += Number(edge.cost)
        }
        assert.equal(total, actual.cost, sample)
      }
  }
  assert.ok(blocked > 0 && reached > 0)
  assert.equal(blocked + reached, 4096)
})
