import assert from 'node:assert/strict'
import test from 'node:test'
import {
  component,
  emit,
  entity,
  every,
  game,
  increment,
  seconds,
  when,
} from '../packages/engine/src/composition'
import { compileWorlds, type WorldHandle } from '../packages/engine/src/worlds'

// Solve the deadline inequality directly in integers. The runtime instead
// keeps fractional carry and advances its next deadline one step at a time.
const deadline = (n: number, hz: number) =>
  Number((BigInt(n) * 2_000_000n + BigInt(hz)) / (2n * BigInt(hz)))
const dueThrough = (us: number, hz: number) =>
  Number(((2n * BigInt(us) + 1n) * BigInt(hz) - 1n) / 2_000_000n)

test('mixed clocks match cumulative rational time across pauses, stalls, visibility changes and JSON restores', () => {
  const meter = game(
    entity(
      'Meter',
      component('beats', 0),
      when(every(seconds(0.125)), increment('beats', 1), emit('beat')),
    ),
  )
  const profiles = [
    ['a', 1, 333333, 'virtual'],
    ['b', 7, 975813, 'realtime'],
    ['c', 23, 1250000, 'virtual'],
    ['d', 59, 500000, 'realtime'],
    ['e', 60, 1000000, 'virtual'],
    ['f', 75, 0, 'virtual'],
    ['g', 120, 1000001, 'virtual'],
    ['h', 1001, 12500, 'realtime'],
    ['i', 77, 9000000, 'manual'],
  ] as const
  const definitions = profiles.map(([id, hz, units, source]) => ({
    id,
    game: meter,
    clock: { hz, source, scale: units / 1e6 },
    execution: { maxSteps: 3, visibility: 'visible' },
  }))
  const live = compileWorlds({ version: 1, definitions }).create()
  let seed = 3571
  function draw(n: number) {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
    return seed % n
  }
  function count(owner: { handle: WorldHandle; beats: number }) {
    live.subscribe(owner.handle, ({ output }) => {
      if (output.name === 'beat') owner.beats++
    })
  }
  try {
    const worlds = profiles.map(([id, hz, units, source]) => {
      const handle = live.instantiate(id, id, 71)
      const w = {
        handle,
        hz,
        units,
        source,
        running: true,
        visible: true,
        steps: 0,
        fundedUs: 0,
        manualUs: 0,
        beats: 0,
      }
      count(w)
      live.start(handle)
      return w
    })
    for (let frame = 1; frame <= 10000; frame++) {
      const source = draw(3) === 0 ? 'realtime' : 'virtual'
      const deltaUs = draw(49147)
      const selected = worlds[draw(worlds.length)]
      if (frame % 13 === 0) {
        selected.running = !selected.running
        if (selected.running) live.resume(selected.handle)
        else live.pause(selected.handle)
      }
      if (frame % 23 === 0) {
        selected.visible = !selected.visible
        live.setVisible(selected.handle, selected.visible)
      }
      if (frame % 7 === 0 && (!selected.running || selected.source === 'manual')) {
        const steps = draw(9) + 1
        live.step(selected.handle, steps)
        const { hz, steps: before } = selected
        selected.manualUs += deadline(before + steps, hz) - deadline(before, hz)
        selected.steps += steps
      }
      const stall = frame % 17 === 0
      assert.deepEqual(live.advance(deltaUs / 1e6, source, stall ? { maxSteps: 0 } : {}), [])
      for (const w of worlds) {
        const active = w.running && w.visible && w.source === source
        if (active) w.fundedUs += deltaUs
        const scaled = BigInt(w.fundedUs) * BigInt(w.units)
        const elapsed = Number(scaled / 1_000_000n) + w.manualUs
        const due = dueThrough(elapsed, w.hz)
        if (active && !stall) w.steps = Math.min(due, w.steps + 3)
        const us = deadline(w.steps, w.hz)
        const beats = Math.floor(us / 125000)
        const a = live.inspect(w.handle)
        assert.deepEqual(
          [a.steps, a.elapsed, a.fraction, a.time, a.values['Meter.beats'], w.beats, a.lag],
          [
            w.steps,
            elapsed,
            Number(scaled % 1_000_000n),
            us / 1e6,
            beats,
            beats,
            due > w.steps ? elapsed - us : 0,
          ],
          'frame ' + frame + ', world ' + w.handle.id,
        )
      }
      if (frame % 173 === 0) {
        const old = selected.handle
        const saved = live.snapshot(old)
        selected.handle = live.restore(JSON.parse(JSON.stringify(saved)), old.id, old)
        assert.deepEqual(live.snapshot(selected.handle), saved)
        assert.throws(() => live.inspect(old), /world.stale/)
        count(selected)
      }
    }
    assert.deepEqual(live.diagnostics(), [])
  } finally {
    live.close()
  }
  assert.ok(Object.values(live.stats()).every((n) => n === 0))
})
