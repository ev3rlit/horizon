import assert from 'node:assert/strict'
import test from 'node:test'
import { EngineFault } from '../packages/engine/src/result'
import {
  component,
  entity,
  game,
  when,
  event,
  set,
  after,
  seconds,
  ref,
  at,
  emit,
  increment,
  fail,
} from '../packages/engine/src/composition'
import { compileWorlds, compileWorldsResult, type ViewSpec } from '../packages/engine/src/worlds'

const door = game(
  entity(
    'Door',
    component('open', 0),
    when(event('use'), set('open', 1), after(seconds(2), set('open', 0))),
    when(at(seconds(0)), emit('mounted')),
  ),
)
const floor = game(
  entity('Hero', component('hp', 100), when(at(seconds(1)), increment('hp', -10), emit('hit'))),
)
const room = {
  id: 'room',
  game: floor,
  scenes: [
    { id: 'east', scene: 'door' },
    { id: 'west', scene: 'door' },
  ],
  assets: ['knight', 'bronze'],
}
const source = {
  version: 1,
  definitions: [room],
  scenes: [
    { id: 'door', game: door },
    {
      id: 'broken',
      game: game(entity('Door', component('open', 0), when(at(seconds(0)), fail('door.jammed')))),
    },
  ],
}

test('Multi-Scene Game: two placements advance on their owner, replace only after successful initialization', () => {
  const live = compileWorlds(source).create()
  const a = live.instantiate('room', 'A'),
    b = live.instantiate('room', 'B')
  const [east, west] = live.scenes(a)
  const opened = ref('Door', 'open')
  const mounts: string[] = []
  live.subscribe(a, ({ scene, output }) => {
    if (output.name === 'mounted') mounts.push(scene!.id)
  })
  assert.deepEqual(mounts, [])
  live.start(a)
  live.start(b)
  assert.deepEqual(mounts, ['east', 'west'])
  live.postScene(west, 'use')
  live.advance(1)
  assert.equal(live.readScene(east, opened), 0)
  assert.equal(live.readScene(west, opened), 1)
  assert.equal(live.readScene(live.scenes(b)[1], opened), 0)
  live.pause(a)
  live.advance(5)
  assert.throws(() => live.place(a, 'broken', 'west', west), /door.jammed/)
  assert.equal(live.readScene(west, opened), 1)
  live.postScene(east, 'use')
  live.unload(east)
  const replacement = live.place(a, 'door', 'east')
  assert.throws(() => live.postScene(east, 'use'), /world.stale/)
  assert.throws(() => live.place(b, 'door', 'east', replacement), /world.stale/)
  live.step(a, 60)
  assert.equal(live.readScene(west, opened), 0)
  assert.equal(live.readScene(replacement, opened), 0)
  const next = live.place(a, 'door', 'west', west)
  assert.throws(() => live.unload(west), /world.stale/)
  assert.deepEqual(live.scenes(a), [next, replacement])
  assert.deepEqual(mounts, ['east', 'west', 'east', 'west'])
  live.close()
  assert.equal(live.stats().scenes, 0)
})

test('scene errors identify the placement in the source', () => {
  const result = compileWorldsResult({ ...source, scenes: [] })
  if (result.ok) assert.fail('unresolved scene')
  assert.deepEqual(result.error.path, ['definitions', 0, 'scenes', 0, 'scene'])
})

const view: ViewSpec = { id: 'portrait', camera: 'eye', target: 'display', assets: ['knight', 'bronze'] }
test('Shared Asset Test and Headless Simulation: independent views borrow once and do not advance the game', async () => {
  const creates: string[] = [],
    releases: string[] = [],
    closed: string[] = []
  const plan = compileWorlds(source)
  const live = plan.create({
    async load(id: string) {
      creates.push(id)
      return {
        value: { name: id },
        release() {
          releases.push(id)
        },
      }
    },
  })
  const solo = plan.create()
  const a = live.instantiate('room', 'A'),
    b = live.instantiate('room', 'B')
  const control = solo.instantiate('room', 'C')
  const frames: number[] = []
  const models: unknown[] = []
  const attach = (world: typeof a, spec: ViewSpec) =>
    live.openView(world, spec, (assets) => {
      models.push(assets.get('knight'))
      return {
        draw(frame) {
          frames.push(frame.time)
        },
        dispose() {
          closed.push(spec.id)
        },
      }
    })
  const [left, right, map] = await Promise.all([
    attach(a, view),
    attach(b, view),
    attach(a, { ...view, id: 'map', camera: 'top', target: 'texture' }),
  ])
  assert.equal(creates.length, 2)
  assert.equal(models[0], models[1])
  assert.equal(models[1], models[2])
  assert.equal(live.stats().views, 3)
  assert.equal(live.stats().references, 6)
  live.start(a)
  live.start(b)
  solo.start(control)
  live.pause(b)
  live.advance(1)
  solo.advance(1)
  live.render(left)
  live.render(right)
  live.render(map)
  assert.deepEqual(frames, [1, 0, 1])
  assert.deepEqual(solo.snapshot(control), live.snapshot(a))
  live.closeView(map)
  assert.throws(() => live.render(map), /world.stale/)
  live.dispose(b)
  assert.deepEqual(releases, [])
  live.render(left)
  live.closeView(left)
  assert.equal(closed.length, 3)
  assert.deepEqual(releases.sort(), ['bronze', 'knight'])
  live.advance(1)
  solo.advance(1)
  assert.deepEqual(solo.snapshot(control), live.snapshot(a))
  live.close()
  solo.close()
  assert.equal(live.stats().references, 0)
})

test('late asset loads and failed view mounts release every lease without touching replacement worlds', async () => {
  let finish!: () => void
  const ready = new Promise<void>((resolve) => {
    finish = resolve
  })
  let loads = 0,
    drops = 0
  const live = compileWorlds(source).create({
    async load(id: string) {
      loads++
      await ready
      return {
        value: id,
        release() {
          drops++
        },
      }
    },
  })
  const a = live.instantiate('room', 'A')
  await assert.rejects(
    live.openView(a, { ...view, assets: ['forbidden'] }, () => assert.fail()),
    /world.asset/,
  )
  assert.equal(loads, 0)
  const pending = live.openView(a, view, () => assert.fail('mount of disposed world'))
  const refused = assert.rejects(pending)
  assert.ok(loads > 0)
  live.dispose(a)
  const other = live.instantiate('room', 'A')
  finish()
  await refused
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(drops, loads)
  await assert.rejects(
    live.openView(other, view, () => {
      throw new Error('mount failed')
    }),
    /mount failed/,
  )
  assert.equal(drops, loads)
  assert.equal(live.stats().views, 0)
  assert.equal(live.stats().references, 0)
  live.close()
})

test('replacing a world during a shared load only cancels its own pending view', async () => {
  const plan = compileWorlds(source)
  for (const waiting of view.assets) {
    for (const shared of [false, true]) {
      for (const drain of [false, true]) {
        let unblock!: () => void
        const gate = new Promise<void>((resolve) => {
          unblock = resolve
        })
        const created: number[] = [],
          released: number[] = [],
          mounted: number[] = [],
          closed: number[] = []
        const live = plan.create({
          async load(key: string) {
            const token = created.length
            created.push(token)
            if (key === waiting) await gate
            return {
              value: token,
              release() {
                released.push(token)
              },
            }
          },
        })
        const empty = live.stats()
        const a = live.instantiate('room', 'A'),
          b = live.instantiate('room', 'B')
        live.start(a)
        live.start(b)
        const attach = (world: typeof a) =>
          live.openView(world, view, (assets) => {
            mounted.push(world.generation)
            return {
              draw(frame) {
                assert.equal(frame.handle, world)
                for (const token of assets.values()) assert.ok(!released.includes(token))
              },
              dispose() {
                closed.push(world.generation)
              },
            }
          })
        const cancelled = assert.rejects(attach(a))
        const sibling = shared ? attach(b) : undefined
        await new Promise((resolve) => setImmediate(resolve))
        assert.equal(created.length, view.assets.indexOf(waiting) + 1)
        const next = live.restore(live.snapshot(a), 'A', a)
        // A new borrower can join an immutable load before the old borrower's
        // cancellation settles. Only a surviving sibling requires pool reuse.
        if (drain) await cancelled
        const replacement = attach(next)
        unblock()
        const [current, other] = await Promise.all([replacement, sibling, cancelled])
        assert.ok(!mounted.includes(a.generation))
        live.render(current)
        live.dispose(next)
        if (other) {
          assert.equal(created.length, view.assets.length)
          assert.equal(released.length, 0)
          live.render(other)
        }
        live.close()
        await new Promise((resolve) => setImmediate(resolve))
        assert.deepEqual(released.sort(), created.sort())
        assert.deepEqual(closed.sort(), mounted.sort())
        assert.deepEqual(live.stats(), empty)
      }
    }
  }
})

test('2D game and UI World: select and cancel without advancing game rules or resolving paused time', async () => {
  const menu = game(
    entity(
      'Picker',
      component('selected', 0),
      when(event('select'), set('selected', 1)),
      when(event('cancel'), set('selected', 0)),
    ),
  )
  const live = compileWorlds({
    version: 1,
    definitions: [
      { id: 'menu', game: menu },
      { id: 'battle', game: floor },
    ],
  }).create()
  const gameWorld = live.instantiate('battle', 'game'),
    ui = live.instantiate('menu', 'inventory')
  const selected = ref('Picker', 'selected')
  live.start(gameWorld)
  live.start(ui)
  live.pause(gameWorld)
  const initial = live.snapshot(gameWorld)
  const seen: number[] = []
  const panel = await live.openView(
    ui,
    { id: 'panel', camera: 'ortho', assets: [], target: 'display' },
    () => ({
      draw(frame) {
        seen.push(frame.values['Picker.selected'])
      },
      dispose() {},
    }),
  )
  for (const action of ['select', 'cancel']) {
    live.post(ui, action)
    live.advance(1)
    live.render(panel)
    assert.equal(live.read(ui, selected), seen.at(-1))
    assert.deepEqual(live.snapshot(gameWorld), initial)
  }
  assert.deepEqual(seen, [1, 0])
  live.resume(gameWorld)
  live.advance(0.5)
  assert.equal(live.inspect(gameWorld).time, 0.5)
  assert.equal(live.read(gameWorld, ref('Hero', 'hp')), 100)
  live.close()
})

test('a failing placement identifies the scene source, local tick and owner without touching a sibling', () => {
  const steps = game(entity('Plate', component('uses', 0), when(at(seconds(0.25)), fail('plate.stuck'))))
  const live = compileWorlds({
    ...source,
    scenes: [...source.scenes, { id: 'plate', game: steps }],
  }).create()
  try {
    const a = live.instantiate('room', 'A'),
      b = live.instantiate('room', 'B')
    live.start(a)
    live.start(b)
    live.advance(0.5)
    const plate = live.place(a, 'plate', 'entry')
    const [failure] = live.advance(0.5)
    assert.equal(failure.code, 'plate.stuck')
    assert.deepEqual(failure.path.slice(0, 3), ['scenes', 2, 'game'])
    assert.equal(failure.context.id, a.id)
    assert.equal(failure.context.generation, a.generation)
    assert.equal(failure.context.placement, plate.id)
    assert.equal(failure.context.placementGeneration, plate.generation)
    assert.equal(failure.context.sceneTick, 250_000)
    assert.equal(failure.context.tick, 750_000)
    assert.equal(live.inspect(a).status, 'failed')
    assert.equal(live.inspect(b).time, 1)
    assert.equal(live.profile(b).errors, 0)
    const old = live.scenes(b)[0]
    assert.throws(
      () => live.place(b, 'broken', old.id, old),
      (error: unknown) => {
        if (!(error instanceof EngineFault)) return false
        assert.deepEqual(error.path.slice(0, 3), ['scenes', 1, 'game'])
        assert.equal(error.data.context.placement, old.id)
        assert.equal(error.data.context.committed, false)
        return true
      },
    )
    assert.equal(live.scenes(b)[0], old)
    assert.equal(live.inspect(b).status, 'running')
  } finally {
    live.close()
  }
})

test('view failures after commit are attributed to their view and never to its replacement', async () => {
  const live = compileWorlds(source).create()
  try {
    const a = live.instantiate('room', 'A')
    live.start(a)
    const target = await live.openView(a, { ...view, assets: [] }, () => ({
      draw() {
        throw Error('lost surface')
      },
      dispose() {
        throw Error('cleanup failed')
      },
    }))
    const saved = live.snapshot(a)
    assert.throws(() => live.render(target), /lost surface/)
    assert.deepEqual(live.snapshot(a), saved)
    assert.equal(live.profile(a).errors, 1)
    const b = live.restore(saved, 'A', a)
    assert.equal(live.profile(b).errors, 0)
    assert.deepEqual(
      live
        .diagnostics()
        .map(({ code, context }) => [
          code,
          context.id,
          context.generation,
          context.view,
          context.committed,
        ]),
      [
        ['world.viewDraw', 'A', a.generation, view.id, true],
        ['world.viewDispose', 'A', a.generation, view.id, true],
      ],
    )
    assert.equal(live.stats().views, 0)
  } finally {
    live.close()
  }
})
