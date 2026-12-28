import { strict as assert } from 'node:assert'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { createRecordingDevice } from '@everlight/rendering/device'
import { fields, openCourse } from './drive'
const source = (name: string) => readFileSync(new URL(name, import.meta.url), 'utf8')
test('production driving controller publishes only confirmed frames, round trips all edits and restarts T', async (t) => {
  const dev = createRecordingDevice({ compute: false })
  const c = openCourse(
    dev,
    source('./red-mesa.world.json'),
    source('../../procedural-modeling/pickup/talus.model.json'),
  )
  const size = [400, 225] as const
  try {
    const first = await c.draw(size, true)
    assert.ok(first && first.instances > 200)
    const original = c.pack()
    const body = c.pick(0.585, 0.678, 16 / 9)
    assert.equal(body?.choice, 'bed')
    assert.ok(body?.hit?.source?.instance)
    assert.equal(c.pick(0.5, 0.02, 16 / 9)?.choice, 'sky')
    assert.equal(c.pick(0.44, 0.94, 16 / 9), undefined)
    const trial = c.edit('bed', 1800, true)
    assert.equal((await c.draw(size, true, trial))?.quality, 'preview')
    assert.throws(() => c.pack())
    assert.equal(c.pick(0.585, 0.678, 16 / 9), undefined)
    assert.equal(c.doc.publication, 1)
    await c.draw(size, true)
    assert.equal(c.pack(), original)
    for (const [control, value, shot] of [
      ['bed', 2080, 'follow'],
      ['bend', 12, 'bend'],
      ['garage', 'sand', 'yard'],
      ['sky', 'sunset', 'vista'],
    ] as const) {
      c.view(shot)
      c.edit(control, value)
      const seen = await c.draw(size, true)
      assert.equal(seen?.publication, c.doc.publication)
      assert.equal(fields(c.doc.recipe)[control], value)
      if (control === 'bend') {
        const road = c.pick(0.5, 0.5, 16 / 9)
        assert.equal(road?.choice, 'bend')
        assert.ok(road?.hit?.id.startsWith('road_0_'))
      }
      if (control === 'garage') {
        assert.equal(c.pick(0.302, 0.566, 16 / 9)?.choice, 'garage')
        assert.equal(c.pick(0.68, 0.56, 16 / 9), undefined)
      }
      c.edit('undo', 0)
      await c.draw(size, true)
      assert.deepEqual(JSON.parse(c.pack()).lock, JSON.parse(original).lock)
    }
    c.view('follow')
    c.reset('replay')
    await c.draw(size, true)
    for (let j = 0; j < 180; j++) {
      assert.ok(c.tick(1 / 15))
      if (j === 44 || j === 100) assert.ok(await c.draw(size))
    }
    assert.equal(c.drive().state().step, 1440)
    const end = c.drive().state()
    c.reset('replay')
    await c.draw(size, true)
    let yields = 0
    const next = async () => {
      yields++
    }
    await c.advance(1.5, () => true, next)
    assert.equal(yields, 14)
    assert.equal(c.drive().state().step, 120)
    await c.advance(0, () => true, next)
    assert.equal(c.drive().state().step, 180)
    for (let i = 0; i < 30; i++) await c.advance(0.35, () => true, next)
    assert.deepEqual(c.drive().state(), end)
    assert.equal(c.mode(), 'park')
    assert.ok(await c.draw(size))
    assert.throws(() => c.edit('bed', 2080))
    c.stop()
    for (let k = 0; k < 90 && !c.stationary(); k++) c.tick(1 / 15)
    assert.ok(c.stationary())
    c.reverse()
    assert.equal(c.status().gear, 'reverse')
    await c.draw(size)
    c.manual()
    c.held.add('up')
    for (let i = 0; i < 14; i++) c.tick(1 / 15)
    await c.draw(size)
    const before = c.drive().state()
    const record = c.take()
    assert.ok(!('state' in record))
    assert.throws(() => c.play({ ...record, cut: 'mismatch' }))
    assert.throws(() => c.play({ ...record, commands: [{ ...record.commands[0], step: 0 }] }))
    assert.deepEqual(c.drive().state(), before)
    c.play(JSON.parse(JSON.stringify(record)))
    while (c.mode() === 'replay') c.tick(0.025)
    assert.deepEqual(c.drive().state(), before)
    for (const key of ['left', 'right']) {
      await t.test(
        `manual ${key} steering and release keep the pickup moving at highway speed`,
        async () => {
          c.reset()
          await c.draw(size, true)
          c.manual()
          c.held.add('up')
          const run = (frames: number) => {
            for (let i = 0; i < frames; i++) assert.ok(c.tick(1 / 30))
            assert.equal(c.mode(), 'manual')
            return c.drive().state()
          }
          const start = run(300)
          assert.equal(start.vMps, 25)
          c.held.add(key)
          const turn = run(15)
          assert.ok((key === 'left' ? -1 : 1) * (turn.yawRad - start.yawRad) > 0.1)
          assert.ok(await c.draw(size))
          c.held.delete(key)
          const released = run(10)
          assert.equal(released.command.steerRad, 0)
          assert.ok(released.vMps > 20)
          assert.ok(released.rearXZ[1] < turn.rearXZ[1])
          assert.ok(await c.draw(size))
        },
      )
    }
    await t.test('a single reverse input clears a boulder after a held turn', async () => {
      c.reset()
      await c.draw(size, true)
      c.manual()
      c.held.add('up')
      for (let i = 0; i < 450; i++) c.tick(1 / 30)
      c.held.add('left')
      for (let i = 0; i < 120 && c.mode() === 'manual'; i++) c.tick(1 / 30)
      const stopped = c.drive().state()
      assert.equal(c.mode(), 'park')
      assert.ok(stopped.barrier.includes('boulder'))
      assert.equal(c.held.size, 0)
      c.reverse()
      c.manual()
      c.held.add('up')
      for (let i = 0; i < 15; i++) assert.ok(c.tick(1 / 30))
      const moving = c.drive().state()
      assert.equal(moving.mode, 'drive')
      assert.equal(moving.command.steerRad, 0)
      assert.ok(moving.vMps < 0)
      assert.ok(moving.rearXZ[1] > stopped.rearXZ[1])
    })
  } finally {
    await c.dispose()
    const usage = c.usage()
    assert.ok(usage.peakCpuBytes > 16777216 && usage.peakDeviceBytes > 0)
    assert.equal(
      usage.owners + usage.cpuBytes + usage.deviceBytes + usage.handles + usage.sharedBytes,
      0,
    )
    console.log({ usage })
    assert.equal(dev.live.length, 0)
    dev.dispose()
  }
})
