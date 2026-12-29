import assert from 'node:assert/strict'
import test from 'node:test'
import { game, component, entity } from 'everlight-engine/composition'
import { compileWorlds } from 'everlight-engine/worlds'
import {
  openAuthoring,
  openAuthoringWorld,
  createAuthoringAssets,
  type AuthoringAsset,
} from '../../packages/engine/src/continuous/index.js'
import { createAuthoringSchedule } from '../../packages/engine/src/continuous/scheduling.js'

const project = compileWorlds({
  version: 1,
  definitions: [
    {
      id: 'room',
      clock: { hz: 60 },
      assets: ['door', 'wide'],
      game: game(entity('Hero', component('hp', 100))),
    },
  ],
})
function four() {
  const a = project.create()
  const main = a.instantiate('room', 'A', 7)
  a.start(main)
  const schedule = createAuthoringSchedule(a)
  const branches = ['B', 'C', 'D'].map((id) => {
    const b = openAuthoringWorld(project, a, main, id)
    return { ...b, lane: schedule.attach(id, b.runtime) }
  })
  return {
    a,
    main,
    schedule,
    branches,
    close() {
      schedule.close()
      for (const b of branches) b.close()
      a.close()
    },
  }
}
test('T19 | each frame funds the foreground before backlog or preview work', () => {
  const { a, main, schedule, branches, close } = four()
  const control = project.create()
  const solo = control.instantiate('room', 'solo', 7)
  control.start(solo)
  let releases = 0
  const submitted: string[] = []
  for (const b of branches) {
    const release = () => releases++
    const cancel = b.lane.preview({ submit: () => assert.fail('cancelled preview'), release })
    cancel()
    cancel()
    b.lane.preview({ submit: () => submitted.push(b.world.id), release })
  }
  const steps: number[] = []
  for (const dt of [1, 0, 0, 0]) {
    schedule.advance(dt, 0)
    control.advance(dt, 'virtual', { maxSteps: 1 })
    steps.push(a.inspect(main).steps)
    assert.deepEqual(a.snapshot(main), control.snapshot(solo))
  }
  assert.deepEqual(steps, [1, 2, 3, 4])
  assert.equal(schedule.stats().cancelled, 3)
  assert.equal(schedule.stats().pending, 3)
  assert.equal(releases, 3)
  for (let i = 0; i < 5; i++) schedule.advance(0, 1)
  assert.deepEqual(submitted, ['B', 'C', 'D'])
  assert.equal(releases, 6)
  schedule.advance(0, 180, 60)
  assert.equal(a.inspect(main).steps, 60)
  assert.deepEqual(
    branches.map((b) => b.runtime.inspect(b.world).steps),
    [60, 60, 60],
  )
  close()
  control.close()
  assert.equal(schedule.stats().pending, 0)
  assert.equal(schedule.stats().lanes, 0)
})
test('P2-08 | pause on two saturated samples and resume on the third with spare capacity', () => {
  const { a, main, schedule, branches, close } = four()
  const submitted: string[] = []
  for (const b of branches)
    b.lane.preview({ submit: () => submitted.push(b.world.id), release: () => {} })
  const results = [0, 0, 1, 1, 1, 1, 1].map((spare, i) => {
    const x = schedule.advance(i ? 0 : 1, spare)
    assert.equal(a.inspect(main).steps, i + 1)
    return [x.paused, ...x.completed.map((c) => c.owner + ':' + c.delay)]
  })
  assert.deepEqual(results, [
    [false],
    [true],
    [true],
    [true],
    [false, 'B:5'],
    [false, 'C:6'],
    [false, 'D:7'],
  ])
  assert.deepEqual(submitted, ['B', 'C', 'D'])
  assert.equal(schedule.stats().released, 3)
  close()
})
test('T19 | hidden, superseded, and expired requests relinquish each owner once', () => {
  const { a, schedule, branches, close } = four()
  const { lane } = branches[0]
  assert.throws(() => schedule.attach('wrong', a), /sharedClock/)
  let releases = 0
  const request = { submit: () => assert.fail('stale'), release: () => releases++ }
  lane.visible(false)
  const cancel = lane.preview(request)
  lane.preview({ ...request, through: 1 })
  cancel()
  schedule.advance(1, 3)
  schedule.advance(0, 3)
  assert.equal(schedule.stats().expired, 1)
  assert.equal(schedule.stats().superseded, 1)
  assert.equal(releases, 2)
  assert.equal(branches[0].runtime.inspect(branches[0].world).steps, 2)
  close()
})
const door = { scope: 'facility', revision: 'v1', byteLength: 4, format: 'u32', interpretation: 'mm' }
const wide = { ...door, revision: 'v2' }
const front = { id: 'front', camera: 'eye', target: 'display' as const, assets: ['door'] }
for (const pinned of [false, true])
  test('T25 | 1,000 isolated edits, renders, cancellations, and disposals, pin=' + pinned, async () => {
    const assets = createAuthoringAssets({
      maxBytes: 8,
      async load(k) {
        return new Uint8Array(new Uint32Array([k.revision === 'v1' ? 2400 : 4800]).buffer)
      },
    })
    const a = project.create(assets.host('A', { door }))
    const main = a.instantiate('room', 'A', 7)
    a.start(main)
    const mount = (expected: number) => (m: ReadonlyMap<string, AuthoringAsset>) => {
      const data = [...m.values()][0]
      return {
        draw() {
          assert.equal(new Uint32Array(data.bytes().buffer)[0], expected)
        },
        dispose() {},
      }
    }
    const av = await a.openView(main, front, mount(2400))
    const owner = openAuthoring({ values: { width: 2400 } })
    const pin = pinned ? await assets.acquire('history', wide) : undefined
    const start = a.stats()
    const schedule = createAuthoringSchedule(a)
    for (let i = 0; i < 1000; i++) {
      const b = openAuthoringWorld(project, a, main, 'B', { assets: assets.host('B', { door, wide }) })
      const lane = schedule.attach('B', b.runtime)
      const doc = owner.branch('B')
      const initial = await b.runtime.openView(b.world, front, mount(2400))
      b.runtime.render(initial)
      const next = doc.edit({ width: 4800 })
      const target = await b.runtime.openView(
        b.world,
        { ...front, id: 'edit', assets: ['wide'] },
        mount(Number(next.values.width)),
      )
      b.runtime.render(target)
      const preview = await assets.acquire('preview', wide)
      const cancel = lane.preview({
        submit: () => assert.fail('cancelled work'),
        release: preview.release,
      })
      if (i % 2 === 0) {
        cancel()
        b.runtime.closeView(initial)
        lane.close()
        b.close()
      } else {
        b.runtime.closeView(target)
        b.close()
        lane.close()
        cancel()
      }
      doc.close()
      assert.equal(b.runtime.stats().subscriptions, 0)
      assert.equal(b.runtime.stats().references, 0)
      assert.equal(schedule.stats().pending, 0)
      assert.equal(schedule.stats().lanes, 0)
      assert.deepEqual(assets.stats().owners, pinned ? { A: 1, history: 1 } : { A: 1 })
      assert.equal(assets.stats().reserved, pinned ? 8 : 4)
      a.render(av)
      assert.deepEqual(a.stats(), start)
    }
    assert.equal(assets.stats().attempts, pinned ? 2 : 1001)
    assert.equal(schedule.stats().released, 1000)
    pin?.release()
    a.close()
    schedule.close()
    owner.close()
    assert.equal(assets.stats().resources, 0)
    assert.equal(assets.stats().reserved, 0)
  })

test('T19 | failing background callbacks cannot consume other lanes or leak their leases', () => {
  const { schedule, branches, close } = four()
  branches[0].lane.preview({
    submit() {
      throw Error('view expired')
    },
    release() {
      throw Error('device lost')
    },
  })
  branches[1].lane.preview({ submit() {}, release() {} })
  const result = schedule.advance(1, 5)
  assert.equal(result.failures.length, 1)
  assert.deepEqual(result.completed, [{ owner: 'C', delay: 1 }])
  assert.deepEqual(
    branches.map((b) => b.runtime.inspect(b.world).steps),
    [1, 1, 1],
  )
  assert.equal(schedule.stats().releaseFailures, 1)
  assert.equal(schedule.stats().released, 1)
  assert.equal(schedule.stats().pending, 0)
  close()
})
