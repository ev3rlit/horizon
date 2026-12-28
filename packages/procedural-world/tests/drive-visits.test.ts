import { strict as assert } from 'node:assert'
import test from 'node:test'
import { err, issue, type Result } from 'everlight-engine/result'
import { memoryStore, type SaveStore } from 'everlight-engine/persistence'
import { openDrive, openVisits, type DriveWorld } from '../src/runtime.js'

function value<T>(r: Result<T>): T {
  if (!r.ok) assert.fail(JSON.stringify(r.error))
  return r.value
}
const flat: DriveWorld = {
  main: { point: (s, t) => ({ x: t, z: -s }), at: () => ({ fx: 0, fz: -1 }) },
  ground: () => ({ height: 0, normal: [0, 1, 0], surface: 'asphalt', key: ['road'] }),
}
const points = [
  { x: 4, z: 1 },
  { x: 5, z: 5 },
  { x: 0, z: -1 },
  { x: 3, z: -500 },
]
function drive(sM: number, generation = 1) {
  return value(openDrive(flat, { sM, initialMps: 25, scope: { id: 'route', generation } }))
}

test('stream visits count the occupied cell, persist on eviction and recover in a new generation', async () => {
  const store = memoryStore()
  const visits = value(openVisits('route', points, store))
  const w = drive(0)
  const start = w.commit()
  const ready = value(await visits.focus(start))
  assert.equal(ready.cell, 'cell_0_0')
  assert.equal(ready.visits, 1)
  assert.deepEqual(ready.active, ['cell_0_0', 'cell_0_-1'])
  ready.active.length = 0
  assert.equal(visits.read().active.length, 2)
  assert.equal(value(await visits.focus(start)).visits, 1)
  value(w.tick())
  const south = value(await visits.focus(w.commit()))
  assert.equal(south.cell, 'cell_0_-1')
  assert.equal(south.visits, 1)
  assert.ok(!(await visits.focus(start)).ok)
  for (let i = 0; i < 240; i++) {
    value(w.tick(8))
    value(await visits.focus(w.commit()))
  }
  assert.deepEqual(visits.read().active, ['cell_0_-4'])
  assert.equal(visits.read().visits, 1)
  const next = drive(0, 2)
  const back = value(await visits.focus(next.commit()))
  assert.equal(back.visits, 2)
  assert.equal(back.resumed, 2)
  assert.ok(!(await visits.focus(w.commit())).ok)
  assert.equal(value(await visits.suspend()).active.length, 0)
  const reopened = value(openVisits('route', points, store))
  const restart = drive(0, 3)
  assert.equal(value(await reopened.focus(restart.commit())).visits, 3)
  value(await reopened.suspend())
  w.dispose()
  next.dispose()
  restart.dispose()
})

test('slow storage coalesces focus requests and cannot publish an obsolete visit', async () => {
  const storage = memoryStore()
  const started = Promise.withResolvers<void>(),
    release = Promise.withResolvers<void>()
  let writes = 0
  const delayed: SaveStore = {
    read: storage.read,
    async write(...args) {
      writes++
      started.resolve()
      await release.promise
      return storage.write(...args)
    },
  }
  const visits = value(openVisits('slow', points, delayed))
  const a = drive(0),
    b = drive(500, 2),
    c = drive(0, 3)
  const first = value(await visits.focus(a.commit()))
  const waiting = visits.focus(b.commit())
  await started.promise
  const latest = visits.focus(c.commit())
  assert.equal(waiting, latest)
  assert.deepEqual(visits.read(), first)
  assert.equal(writes, 1)
  release.resolve()
  const home = value(await latest)
  assert.equal(home.cell, 'cell_0_0')
  assert.equal(home.visits, 2)
  assert.equal(home.resumed, 2)
  assert.equal(writes, 3)
  const again = drive(500, 4)
  assert.equal(value(await visits.focus(again.commit())).visits, 1)
  value(await visits.suspend())
  for (const world of [a, b, c, again]) world.dispose()
})

test('failed suspension holds the live regions until the same revision can be saved', async () => {
  const storage = memoryStore()
  let deny = true
  const visits = value(
    openVisits('failure', points, {
      read: storage.read,
      write(...args) {
        if (deny && args[0].includes('cell_0_-1')) return err(issue('save.offline', { phase: 'effect' }))
        return storage.write(...args)
      },
    }),
  )
  const w = drive(0)
  const active = value(await visits.focus(w.commit()))
  const stop = visits.suspend()
  assert.equal(stop, visits.suspend())
  assert.ok(!(await visits.focus(w.commit())).ok)
  const failed = await stop
  assert.ok(!failed.ok)
  assert.equal(failed.error.code, 'save.offline')
  assert.deepEqual(visits.read(), active)
  deny = false
  assert.equal(value(await visits.suspend()).active.length, 0)
  assert.equal(value(await visits.focus(w.commit())).visits, 1)
  value(await visits.suspend())
  w.dispose()
})
