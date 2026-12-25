import test from 'node:test'
import assert from 'node:assert/strict'
import { parse, stringify } from 'yaml'
import { compileGame } from '../../packages/engine/src/composition/index.js'
import {
  AbilityRuntime,
  gameplay,
  attributeSet,
  spells as s,
  type AbilitySystem,
} from '../../packages/engine/src/gameplay/index.js'

const fork = s.chain(s.impact, {
  reach: 5,
  jump: 3,
  hitsByLevel: [2, 3],
  alive: 'Health',
  amplify: { tag: 'State.Wet', multiplier: 2 },
})
const runtime = AbilityRuntime.processor()
const plan = compileGame(
  gameplay({
    ...s.catalog(fork.hit, attributeSet('Body', { id: 'Health', base: 12 })),
    actors: ['Hero', 'Stone', 'Twig', 'Grass', 'Flower'].map((id) => ({
      id,
      attributes: ['Body'],
      grants: [fork.hit.id],
    })),
  }),
  { processors: [runtime] },
)

function body(actor: AbilitySystem, x: number, y = 0, z = 0) {
  return { actor, center: [x, y, z] as [number, number, number] }
}
test('chain hits are ordered, closed on both boundaries and never hit a second copy of a target', () => {
  const run = plan.create(),
    api = run.processor(runtime)
  const a = body(api.actor('Stone'), -5),
    b = body(api.actor('Twig'), 3, 4)
  const c = body(api.actor('Grass'), 3, 4, 3),
    d = body(api.actor('Flower'), 6, 4, 3)
  const select = (level: number) =>
    Array.from(s.chainHits(fork, api, level, [0, 0, 0], [b, a, b, c, d]), (row) => row.target.actor.id)
  assert.deepEqual(select(1), [b.actor.id, c.actor.id])
  assert.deepEqual(select(2), [b.actor.id, c.actor.id, d.actor.id])
  b.center[0] += 0.001
  assert.deepEqual(select(2), [a.actor.id])
  a.center[0] -= 0.001
  assert.deepEqual(select(2), [])
  assert.throws(() => select(0), RangeError)
  assert.throws(() => select(3), RangeError)
  assert.throws(() => select(1.5), RangeError)
  a.center[0] = NaN
  assert.throws(() => select(1), RangeError)
  run.dispose()
})

test('resuming a jump sees live knockback, deaths, tagged damage and each normal cast', () => {
  const run = plan.create(),
    other = plan.create(),
    api = run.processor(runtime),
    owner = api.actor('Hero')
  const rock = body(api.actor('Stone'), 5),
    twig = body(api.actor('Twig'), 9)
  const leaf = body(api.actor('Grass'), 6),
    flower = body(api.actor('Flower'), 12)
  const stale = body(other.processor(runtime).actor('Stone'), 1)
  const targets = [stale, leaf, rock, twig, flower]
  const result = []
  for (const { from, to, target, multiplier } of s.chainHits(fork, api, 2, [0, 0, 0], targets)) {
    assert.equal(
      owner.tryActivate(owner.readGrants()[0], target.actor, {
        setByCaller: { 'Impact.Change': -4 * multiplier },
      }).status,
      'Succeeded',
    )
    result.push([from[0], to[0], target.actor.read('Health')])
    if (target === rock) {
      rock.center[0] = 6
      assert.equal(leaf.actor.setBase('Health', 0).status, 'Succeeded')
      assert.equal(twig.actor.addTag('State.Wet.Rain').status, 'Succeeded')
    }
  }
  assert.deepEqual(result, [
    [0, 5, 8],
    [6, 9, 4],
    [9, 12, 8],
  ])
  assert.equal(stale.actor.read('Health'), 12)
  run.dispose()
  other.dispose()
})

test('chain declarations round-trip as portable data and reject bad limits and callbacks', () => {
  assert.deepEqual(s.readChain(parse(stringify(fork))), fork)
  assert.ok(Object.isFrozen(fork.hitsByLevel))
  assert.ok(Object.isFrozen(fork.hit.steps[0]))
  for (const invalid of [
    { reach: -1 },
    { jump: Infinity },
    { hitsByLevel: [0] },
    { hitsByLevel: [513] },
    { alive: 'Bad..Tag' },
    { hit: s.contactDamage },
    { select: () => null },
  ])
    assert.throws(() => s.readChain({ ...fork, ...invalid }))
})

test('a despawned target leaves a captured contact point for the following jump', () => {
  const run = plan.create(),
    api = run.processor(runtime)
  const fresh = api.createSystem(['Body'])
  assert.ok(fresh.status === 'Succeeded')
  const first = body(fresh.value, 4),
    next = body(api.actor('Twig'), 7)
  const hits = s.chainHits(fork, api, 1, [0, 0, 0], [first, next])
  const one = hits.next()
  assert.ok(!one.done)
  assert.equal(first.actor.dispose().status, 'Succeeded')
  first.center[0] = NaN
  const two = hits.next()
  assert.ok(!two.done)
  assert.deepEqual(two.value.from, [4, 0, 0])
  assert.equal(two.value.target.actor.id, next.actor.id)
  assert.equal(hits.next().done, true)
  run.dispose()
})
