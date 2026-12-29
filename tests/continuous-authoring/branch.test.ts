import test from 'node:test'
import assert from 'node:assert/strict'
import { compileWorlds } from 'everlight-engine/worlds'
import { game, entity, component, when, event, emit, increment, ref } from 'everlight-engine/composition'
import { set } from 'everlight-engine/context'
import {
  openAuthoringWorld,
  openAuthoring,
  resolveBindings,
  recordAuthoringReplay,
  replayAuthoring,
} from 'everlight-engine/live'
import { bindWorldInputs, captureWorld } from '../../packages/engine/src/worlds/capture'
import { EngineFault } from 'everlight-engine/result'
import { algebra } from '../../packages/engine/src/composition/algebra'
import { gameplay, AbilityRuntime } from '../../packages/engine/src/gameplay'

const project = (hp = 100) => ({
  version: 1,
  contexts: { version: 1, inputs: [{ id: 'language', type: 'string', default: 'ko' }] },
  definitions: [
    {
      id: 'hall',
      clock: { hz: 60 },
      game: game(
        entity(
          'Hero',
          component('hp', hp),
          when(event('hit'), increment('hp', -10), emit('file'), emit('analytics'), emit('network')),
        ),
      ),
    },
  ],
})
test('P0 T01 T20 X01 | independent playable runs pin inherited context, isolate outputs and handles', (t) => {
  const plan = compileWorlds(project()),
    a = plan.create(),
    h = a.instantiate('hall', 'A', 7)
  t.after(() => a.close())
  const log: string[] = []
  a.subscribe(h, (x) => log.push(x.output.name))
  a.applyContext([set('language', 'ja')])
  a.start(h)
  a.advance(2)
  const save = a.snapshot(h)
  assert.equal(save.clock.steps, 120)
  const b = openAuthoringWorld(plan, a, h, 'A'),
    c = openAuthoringWorld(plan, a, h, 'C', { context: 'resolve' })
  t.after(() => {
    b.close()
    c.close()
  })
  assert.deepEqual(b.world, h)
  assert.throws(() => b.runtime.inspect(h), /world.stale/)
  assert.equal(b.runtime.inspectContext('language', b.world).value, 'ja')
  assert.deepEqual(
    c.context.differences.map((x) => [x.value, x.current]),
    [['ja', 'ko']],
  )
  for (const run of [b, c]) {
    assert.equal(run.runtime.inspect(run.world).steps, 120)
    run.runtime.post(run.world, 'hit')
    run.runtime.advance(1 / 60)
    assert.equal(run.runtime.inspect(run.world).steps, 121)
    assert.equal(run.runtime.read(run.world, ref('Hero', 'hp')), 90)
    assert.deepEqual(
      run.effects().events.map((x) => x.output.name),
      ['file', 'analytics', 'network'],
    )
  }
  assert.deepEqual(a.snapshot(h), save)
  assert.throws(
    () => openAuthoringWorld(plan, a, h, 'leak', { effects: 'forward' as 'record' }),
    /effects/,
  )
  assert.throws(() => openAuthoringWorld(compileWorlds(project(120)), a, h, 'bad'), /snapshot.plan/)
  assert.equal(log.length, 0)
  a.post(h, 'hit')
  a.advance(1 / 60)
  assert.deepEqual(log, ['file', 'analytics', 'network'])
})
test('T20 | isolate all three effects on execution and replay', (t) => {
  const plan = compileWorlds(project()),
    a = plan.create(),
    h = a.instantiate('hall', 'A')
  const permitted: string[] = []
  t.after(() => a.close())
  a.subscribe(h, ({ output }) => permitted.push(output.name))
  a.start(h)
  a.pause(h)
  const b = openAuthoringWorld(plan, a, h, 'B')
  t.after(b.close)
  const recording = recordAuthoringReplay(b.runtime, b.world, 1)
  b.runtime.post(b.world, 'hit')
  b.runtime.step(b.world)
  recording.sample()
  const result = replayAuthoring(plan, recording.finish())
  assert.equal(result.grade, 'exact')
  const actions = ['file', 'analytics', 'network']
  assert.deepEqual(
    b.effects().events.map((e) => e.output.name),
    actions,
  )
  assert.deepEqual(
    result.result.requests.map((e) => e.output.name),
    actions,
  )
  assert.deepEqual(permitted, [])
  a.post(h, 'hit')
  a.step(h)
  assert.deepEqual(permitted, actions)
})
test('X02 | opaque queued input cannot be cloned, reported address and pending input survive', (t) => {
  const data = project()
  const plan = compileWorlds({
    ...data,
    definitions: [{ ...data.definitions[0], clock: { hz: 60, source: 'manual' } }],
  })
  const a = plan.create(),
    h = a.instantiate('hall', 'A')
  t.after(() => a.close())
  a.start(h)
  const hp = ref('Hero', 'hp')
  captureWorld(a, h, [hp], () => {})
  const port = bindWorldInputs(a, h, {
    consume(_action, output) {
      output.trySend('hit')
    },
    commit() {},
    fail() {
      assert.fail()
    },
  })
  port.enqueue({ callback: () => {} })
  assert.throws(
    () => openAuthoringWorld(plan, a, h, 'B'),
    (e) => {
      assert.ok(e instanceof EngineFault)
      assert.equal(e.data.code, 'world.unsupported')
      assert.deepEqual(e.data.path, ['inbox', 0])
      return true
    },
  )
  assert.equal(a.inspect(h).pending, 1)
  a.step(h)
  assert.equal(a.read(h, hp), 90)
})
test('P0 X02 | unsupported custom algebra and gameplay never reset the source', () => {
  const rules = gameplay({
    definitions: [
      {
        schemaVersion: 1,
        kind: 'AttributeSet',
        id: 'Stats',
        data: { attributes: [{ id: 'Health', base: 100, min: 0 }] },
      },
    ],
    actors: [{ id: 'Hero', attributes: ['Stats'] }],
    random: 'simulation',
  })
  for (const p of [
    compileWorlds(project(), { algebra: algebra() }),
    compileWorlds(
      { version: 1, definitions: [{ id: 'hall', game: rules }] },
      { processors: [AbilityRuntime.processor()] },
    ),
  ]) {
    const a = p.create(),
      h = a.instantiate('hall', 'A')
    try {
      a.start(h)
      assert.throws(() => openAuthoringWorld(p, a, h, 'B'), /world.unsupported/)
      assert.equal(a.inspect(h).status, 'running')
    } finally {
      a.close()
    }
  }
})
test('P0 T04 T07 T08 | instance override and independent level edit survive concurrent completion', () => {
  const inherited = { east: 'width', west: 'width' }
  const owner = openAuthoring({ values: { width: 2400, tree: 3 }, writable: (key) => key !== 'west' })
  for (const order of [0, 1]) {
    const b = owner.branch('B' + order)
    const edits: Record<string, number>[] = [{ tree: 5 }, { east: 4800 }]
    if (order) edits.reverse()
    for (const edit of edits) b.edit(edit, 0)
    assert.deepEqual(resolveBindings(b.read().values, inherited), {
      tree: 5,
      east: 4800,
      west: 2400,
      width: 2400,
    })
    b.edit({ width: 3000 })
    assert.equal(resolveBindings(b.read().values, inherited).west, 3000)
    assert.equal(resolveBindings(b.read().values, inherited).east, 4800)
    assert.throws(() => b.edit({ west: 2000 }), /denied/)
    b.batch([{ remove: ['east'] }])
    b.edit({ width: 4800 })
    assert.deepEqual(resolveBindings(b.read().values, inherited), {
      tree: 5,
      east: 4800,
      west: 4800,
      width: 4800,
    })
  }
  assert.deepEqual(owner.read().values, { width: 2400, tree: 3 })
})
test('P0 X03 T07 | discard late work and cancelled work exactly once', async () => {
  const b = openAuthoring({ values: { width: 2400 } }).branch('B')
  const discarded: number[] = []
  let resolve!: (v: number) => void
  const first = b.preview(
    { set: { width: 3600 } },
    () => new Promise<number>((r) => (resolve = r)),
    (v) => discarded.push(v),
  )
  assert.equal(
    await b.preview(
      { set: { width: 4800 } },
      async (v) => Number(v.width),
      (v) => discarded.push(v),
    ),
    4800,
  )
  resolve(3600)
  assert.equal(await first, undefined)
  const cancelled = b.preview(
    { set: { width: 5000 } },
    async () => 5000,
    (v) => discarded.push(v),
  )
  b.close()
  assert.equal(await cancelled, undefined)
  assert.deepEqual(discarded, [3600, 5000])
})
test('P0 X08 | grouped publication retains fine-grained reversible history', () => {
  const b = openAuthoring({ values: {} }).branch('B')
  assert.deepEqual(b.batch([{ set: { frame: 1, width: 2400 } }, { set: { width: 4800 } }]), {
    revision: 1,
    values: { frame: 1, width: 4800 },
  })
  assert.deepEqual(b.undo().values, { frame: 1, width: 2400 })
  assert.deepEqual(b.undo().values, {})
  assert.equal(b.redo().values.width, 2400)
  assert.equal(b.redo().values.width, 4800)
})
