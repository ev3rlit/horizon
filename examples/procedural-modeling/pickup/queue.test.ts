import test from 'node:test'
import assert from 'node:assert/strict'
import { continuesPreview, frameQueue } from './queue'
import { Orbit } from './orbit'
import { shots } from './studio'

test('only latest state submits after a direction change during an asynchronous update', async () => {
  const raf: (() => void)[] = [],
    drawn: string[] = [],
    seen: string[] = []
  const gate = Promise.withResolvers<void>()
  const q = frameQueue<string>(
    async (task, sample, current) => {
      seen.push(task)
      if (task === 'early') await gate.promise
      if (current()) drawn.push(task + sample)
      return sample < 3
    },
    (error) => assert.fail(String(error)),
    (job) => raf.push(job),
  )
  const advance = async () => {
    assert.equal(raf.length, 1)
    raf.shift()!()
    await new Promise((r) => setImmediate(r))
  }
  q.set('early')
  await advance()
  for (let i = 0; i < 35; i++) q.set('draft' + i)
  q.set('reversed')
  assert.equal(raf.length, 0)
  gate.resolve()
  await new Promise((r) => setImmediate(r))
  await advance()
  q.set('latest')
  for (let i = 0; i < 4; i++) await advance()
  assert.deepEqual(seen, ['early', 'reversed', 'latest', 'latest', 'latest', 'latest'])
  assert.deepEqual(drawn, ['reversed0', 'latest0', 'latest1', 'latest2', 'latest3'])
  await q.stop()
  q.set('stale')
  assert.equal(raf.length, 0)
})
test('stopping a pending frame never submits its stale state or auto-retries a failed device', async () => {
  const raf: (() => void)[] = [],
    errors: unknown[] = []
  const q = frameQueue(
    async () => {
      throw Error('device')
    },
    (e) => errors.push(e),
    (job) => raf.push(job),
  )
  q.set(1)
  raf.shift()!()
  await new Promise((r) => setImmediate(r))
  q.set(2)
  assert.equal(raf.length, 0)
  assert.equal(errors.length, 1)
  const late = frameQueue(
    async () => {
      assert.fail('unmounted')
    },
    (error) => assert.fail(String(error)),
    (job) => raf.push(job),
  )
  late.set(1)
  await late.stop()
  raf.shift()!()
})
test('pan, orbit and zoom respect the pivot and reset to the declared camera', () => {
  const orbit = new Orbit(),
    size = [1200, 760] as const
  const before = orbit.camera(size)
  orbit.pan(63, -88, size)
  orbit.rotate(201, 124)
  orbit.zoom(177)
  assert.notDeepEqual(orbit.camera(size), before)
  orbit.preset('rear')
  assert.deepEqual(orbit.camera(size), before)
  orbit.preset('head')
  assert.deepEqual(orbit.camera(size).position, shots.head.eye)
})

test('a queued drag preserves the confirmed frame until its successor submits', async () => {
  const view = { input: { preview: true }, camera: {}, size: [1198, 854] as const, matte: true }
  const next = { ...view, input: { preview: true } }
  const raf: (() => void)[] = []
  const seen: (typeof view)[] = []
  const confirmation = Promise.withResolvers<void>()
  let pending = view
  const queue = frameQueue<typeof view>(
    async (submitted, _, current) => {
      if (!current()) return false
      await confirmation.promise
      if (current() || continuesPreview(submitted, pending)) seen.push(submitted)
      return false
    },
    (error) => assert.fail(String(error)),
    (run) => raf.push(run),
  )
  queue.set(pending)
  raf.shift()!()
  queue.set((pending = next))
  assert.equal(seen.length, 0)
  confirmation.resolve()
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(seen.length, 1)
  assert.equal(seen[0], view)
  raf.shift()!()
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(seen[1], next)
  await queue.stop()
  const full = { ...view, input: { preview: false } }
  assert.ok(!continuesPreview(view, full))
  assert.ok(!continuesPreview(full, next))
  assert.ok(!continuesPreview(view, { ...next, camera: {} }))
  assert.ok(!continuesPreview(view, { ...next, size: [960, 540] }))
  assert.ok(!continuesPreview(view, { ...next, matte: false }))
})
