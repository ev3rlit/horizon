import assert from 'node:assert/strict'
import test from 'node:test'
import {
  component,
  emit,
  entity,
  event,
  every,
  game,
  increment,
  seconds,
  when,
} from '../packages/engine/src/composition'
import { inherit, set } from '../packages/engine/src/context'
import { compileWorlds, compileWorldsResult } from '../packages/engine/src/worlds'

const knight = game(
  entity(
    'Knight',
    component('x', 0),
    when(every(seconds(0.5)), increment('x', 1)),
    when(event('act'), emit('acted')),
  ),
)
const project = {
  version: 1,
  contexts: {
    version: 1,
    inputs: [{ id: 'language', type: 'string', choices: ['ko', 'en', 'fr'], default: 'ko' }],
  },
  definitions: [
    { id: 'battle', game: knight },
    { id: 'preview', game: knight, context: { language: 'en' } },
  ],
  scenes: [{ id: 'room', game: knight }],
}
test('Context Inspector: inherited and pinned language changes leave game clocks and state intact', () => {
  const live = compileWorlds(project).create()
  const a = live.instantiate('battle', 'A'),
    b = live.instantiate('preview', 'B')
  live.start(a)
  live.start(b)
  live.advance(0.5)
  live.pause(a)
  const before = [live.snapshot(a), live.snapshot(b)]
  const changes: unknown[] = []
  live.subscribeContext(a, 'language', (value) => changes.push(value))
  assert.equal(live.stats().subscriptions, 1)
  live.applyContext([set('language', 'fr')])
  assert.equal(live.inspectContext('language', a).provider, 'runtime')
  assert.equal(live.inspectContext('language', a).value, 'fr')
  assert.equal(live.inspectContext('language', b).value, 'en')
  assert.deepEqual(live.inspectContext('language', b).provider, b)
  assert.deepEqual(before, [live.snapshot(a), live.snapshot(b)])
  live.applyContext([inherit('language')], b)
  assert.equal(live.inspectContext('language', b).value, 'fr')
  assert.throws(() => live.applyContext([set('language', 'xx')]), /context.choice/)
  assert.equal(live.inspectContext('language', b).value, 'fr')
  live.dispose(a)
  assert.throws(() => live.inspectContext('language', a), /world.stale/)
  live.applyContext([set('language', 'ko')])
  assert.deepEqual(changes, ['fr'])
  assert.equal(live.stats().subscriptions, 0)
  live.close()
})
test('context references are checked at the definition and never registered on failure', () => {
  const result = compileWorldsResult({
    ...project,
    definitions: [{ id: 'bad', game: knight, context: { missing: true } }],
  })
  assert.ok(!result.ok)
  assert.equal(result.error.code, 'context.missing')
  assert.deepEqual(result.error.path, ['definitions', 0, 'context', 'missing'])
})
test('World Profiler: lag, queue, live state buffers, bounded traces and view costs are local', async () => {
  const live = compileWorlds(project).create()
  const a = live.instantiate('battle', 'A'),
    b = live.instantiate('battle', 'B')
  live.start(a)
  live.start(b)
  live.pause(b)
  live.post(b, 'act')
  live.advance(1, 'virtual', { maxSteps: 3 })
  const base = live.profile(a)
  assert.deepEqual([base.ticks.count, base.lagUs, live.profile(b).queued], [3, 950000, 1])
  assert.ok(base.ownedStateBytes > 0)
  assert.equal(base.entities, 1)
  const room = live.place(a, 'room', 'inn')
  assert.equal(live.profile(a).ownedStateBytes, 2 * base.ownedStateBytes)
  assert.equal(live.profile(a).entities, 2)
  live.unload(room)
  assert.equal(live.profile(a).ownedStateBytes, base.ownedStateBytes)
  const view = await live.openView(
    a,
    { id: 'ui', camera: 'map', target: 'display', assets: [] },
    () => ({ draw() {}, dispose() {} }),
  )
  live.render(view)
  assert.equal(live.profile(a).frames.count, 1)
  assert.equal(live.profile(b).frames.count, 0)
  live.step(b)
  for (let i = 0; i < 300; i++) {
    live.post(b, 'act')
    live.step(b)
  }
  const stats = live.profile(b)
  assert.equal(stats.ticks.count, 301)
  assert.equal(stats.ticks.samples, 256)
  assert.ok(stats.ticks.p95Ms >= stats.ticks.p50Ms)
  assert.deepEqual([stats.accepted, stats.outputs, stats.queued], [301, 301, 0])
  assert.equal(live.trace(b).length, 128)
  assert.equal(live.trace(b).at(-1)?.name, 'acted')
  assert.ok(live.trace(b).every((item) => item.world === b))
  assert.ok(live.trace(a).every((item) => item.world === a))
  live.close()
})
