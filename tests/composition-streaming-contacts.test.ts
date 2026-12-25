import test from 'node:test'
import assert from 'node:assert/strict'
import {
  bounds,
  component,
  emit,
  entity,
  err,
  event,
  game,
  increment,
  issue,
  ok,
  payload,
  ref,
  sequence,
  set,
  when,
  type Result,
} from '../packages/engine/src/composition'
import { integerInput, sphere, sweep, type Point } from '../packages/engine/src/domains'
import { memoryStore } from '../packages/engine/src/persistence'
import {
  type Chunk,
  asset,
  chunk,
  compileStreaming,
  compileStreamingResult,
  grid,
  meters,
  streaming,
} from '../packages/engine/src/streaming'

function value<T>(result: Result<T>) {
  if (!result.ok) assert.fail(JSON.stringify(result.error))
  return result.value
}
function problem(result: Result<unknown>, code: string) {
  if (result.ok) assert.fail(code)
  assert.equal(result.error.code, code)
  return result.error
}
const house = game(
  entity(
    'Door',
    component('visits', 0),
    component('x', 0.5, bounds(0, 10)),
    when(event('shift'), set('x', payload())),
    when(event('knock'), sequence(increment('visits', payload()), emit('bell'))),
  ),
)
const visits = ref('Door', 'visits')
const dock = chunk('dock', -1, 0, house, sphere('Door', [4.5, 0, 3], 1))
const market = chunk('market', 0, 0, house, sphere('Door', [ref('Door', 'x'), 0, 3], 0.75))
const tower = chunk('tower', 1, 0, house, sphere('Door', [3, 0, 3], 1))
const crossing = sweep('arrive', 'knock', {
  from: [-2, 0, 3],
  to: [5, 0, 3],
  radius: 0.25,
  input: integerInput(1, 3),
})

test('A body straddling a cell boundary is queried in world space, dispatched exactly once and restored with its dynamic position', async () => {
  const plan = compileStreaming(streaming('Trip', grid(meters(10), 1), dock, market, tower))
  const world = plan.open(memoryStore())
  value(await world.focus(-0.01, 0))
  const contact = value(world.probe(crossing))
  assert.deepEqual(contact, {
    chunk: 'market',
    entity: 'Door',
    fraction: 1.5 / 7,
    point: [-0.25, 0, 3],
    normal: [-1, 0, 0],
  })
  assert.equal(value(value(world.get('market')).read(visits)), 0)
  problem(world.act(crossing, 4), 'domain.argument')
  assert.deepEqual(world.drain(), [])
  assert.deepEqual(value(world.act(crossing, 3)), contact)
  assert.equal(value(value(world.get('dock')).read(visits)), 0)
  assert.equal(value(value(world.get('market')).read(visits)), 3)
  assert.deepEqual(
    world.drain().map((e) => [e.chunk, e.kind === 'output' && e.output.name]),
    [['market', 'bell']],
  )
  value(value(world.get('market')).send('shift', 8))
  assert.equal(value(world.probe(crossing)), null)
  problem(world.act(crossing), 'physics.miss')
  value(await world.focus(80, 0))
  value(await world.focus(0, 0))
  assert.equal(value(world.probe(crossing)), null)
  assert.equal(value(value(world.get('market')).read(visits)), 3)
  const back = sweep('return', 'knock', { from: [16, 0, 3], to: [-6, 0, 3] })
  assert.equal(value(world.act(back)).chunk, 'tower')
  assert.equal(value(value(world.get('tower')).read(visits)), 1)
})

test('Unknown cells block uncertain results, while a miss off the path or an earlier known hit is safe', async () => {
  const world = compileStreaming(streaming('Walk', grid(meters(10)), market, dock, tower)).open(
    memoryStore(),
  )
  value(await world.focus(-0.1, 0))
  const unavailable = problem(world.act(crossing), 'stream.unloaded')
  assert.deepEqual(unavailable.path, ['chunks', 0, 'bodies', 0])
  assert.equal(unavailable.context.committed, false)
  assert.equal(unavailable.context.chunk, 'market')
  assert.deepEqual(world.drain(), [])
  const ahead = sweep('forward', 'knock', { from: [-9, 0, 3], to: [22, 0, 3] })
  assert.equal(value(world.act(ahead)).chunk, 'dock')
  assert.equal(value(world.probe(sweep('sky', 'knock', { from: [-9, 12, 3], to: [22, 12, 3] }))), null)
  value(await world.focus(14, 0))
  problem(world.probe(ahead), 'stream.unloaded')
  assert.equal(value(value(world.get('tower')).read(visits)), 0)
})

test('Closed endpoints and equal-time contacts use stable qualified IDs across selection order', async () => {
  const a = chunk('a', 0, 0, house, sphere('Door', [0, 0, 1], 1))
  const z = chunk('z', -1, 0, house, sphere('Door', [10, 0, 1], 1))
  for (const pair of [
    [a, z],
    [z, a],
  ]) {
    const world = compileStreaming(streaming('Tie', grid(meters(10), 1), pair)).open(memoryStore())
    value(await world.focus(0, 0))
    const tangent = sweep('touch', 'knock', { from: [-5, 1, 1], to: [0, 1, 1] })
    const result = value(world.act(tangent))
    assert.equal(result.fraction, 1)
    assert.equal(result.chunk, 'a')
    const still = sweep('stay', 'knock', { from: [0, 0, 1], to: [0, 0, 1] })
    assert.equal(value(world.probe(still))?.fraction, 0)
    assert.equal(value(world.probe({ ...tangent, layer: 'other' })), null)
    problem(world.act({ ...tangent, event: 'none' }), 'domain.event')
    problem(world.act({ ...tangent, from: [ref('Door', 'x'), 0, 0] }), 'stream.worldPoint')
    assert.equal(value(value(world.get('a')).read(visits)), 1)
    assert.equal(value(value(world.get('z')).read(visits)), 0)
  }
})

test('Bad spatial contracts are rejected at the inline body or while linking a deferred game', async () => {
  const make = (c: typeof market) => streaming('Trip', grid(meters(10)), c)
  const testBody = (body: ReturnType<typeof sphere>) =>
    compileStreamingResult(make(chunk('bad', 0, 0, house, body)))
  const invalid = problem(testBody(sphere('Door', [ref('Door', 'visits'), 3, 2], 1)), 'stream.unbounded')
  assert.deepEqual(invalid.path, ['chunks', 0, 'bodies', 0, 'center', 0])
  problem(testBody(sphere('Door', [1, 0, 11], 1)), 'stream.outside')
  problem(testBody(sphere('Other', [1, 0, 1], 1)), 'domain.entity')
  problem(testBody(sphere('Door', [1, ref('Door', 'z'), 1], 1)), 'domain.reference')
  const lazy = chunk('shop', 1, 0, asset('house'), sphere('Door', [1, 0, 1], 1))
  const world = compileStreaming(streaming('Deferred', grid(meters(10)), market, lazy)).open(
    memoryStore(),
    {
      load: (id) => (id === 'house' ? ok(game()) : err(issue('missing'))),
    },
  )
  value(await world.focus(5, 0))
  const error = problem(await world.focus(15, 0), 'domain.entity')
  assert.deepEqual(error.path, ['chunks', 1, 'bodies', 0, 'entity'])
  assert.deepEqual(world.active, ['market'])
})

test('Spatial pruning agrees with the independent quadratic equation on thousands of sparse sweeps', async () => {
  let state = 18
  const random = () => (state = (Math.imul(1664525, state) + 1013904223) >>> 0) / 4294967296
  const cells: Chunk[] = []
  const centers: { chunk: string; point: Point; radius: number }[] = []
  for (let u = -6; u <= 6; u++)
    for (let v = -6; v <= 6; v++) {
      if (random() < 0.2) continue
      const center: Point = [random() * 12, random() * 8 - 4, random() * 12]
      const id = 'area' + cells.length
      const radius = 0.1 + random() * 4
      cells.push(chunk(id, u, v, house, sphere('Door', center, radius)))
      centers.push({ chunk: id, point: [u * 12 + center[0], center[1], v * 12 + center[2]], radius })
    }
  const world = compileStreaming(streaming('Sweep', grid(meters(12), 6), cells)).open(memoryStore())
  value(await world.focus(0, 0))
  const point = (): Point => [random() * 192 - 96, random() * 20 - 10, random() * 192 - 96]
  let hits = 0
  for (let i = 0; i < 2400; i++) {
    const from = point(),
      to = point(),
      r = random() * 2.5
    const d = to.map((x, j) => x - from[j])
    const dot = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
    const a = dot(d, d)
    let expected: string | undefined,
      fraction = Infinity
    for (const body of centers) {
      const delta = from.map((x, j) => x - body.point[j])
      const b = 2 * dot(delta, d),
        c = dot(delta, delta) - (r + body.radius) ** 2,
        disc = b * b - 4 * a * c
      if (disc < 0) continue
      const t = c <= 0 ? 0 : (-b - Math.sqrt(disc)) / (2 * a)
      if (t >= 0 && t <= 1 && (t < fraction || (t === fraction && body.chunk < expected!))) {
        expected = body.chunk
        fraction = t
      }
    }
    const result = value(world.probe(sweep('sample', 'knock', { from, to, radius: r })))
    assert.equal(result?.chunk, expected)
    if (result) {
      hits++
      assert.ok(Math.abs(result.fraction - fraction) < 1e-9)
    }
  }
  assert.ok(hits > 300 && hits < 2000)
  assert.deepEqual(world.drain(), [])
})
