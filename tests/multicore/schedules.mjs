import { Laboratory, firstDifference } from '../../examples/multi-world-runtime/lab/laboratory.ts'
import { ResidentLaboratory } from '../../examples/multi-world-runtime/lab/resident.ts'
import { createCpuPool } from '../../packages/engine/src/cpu/internal.js'
import { MiB } from '../../packages/engine/src/cpu/wire.js'
import { worldView } from '../../packages/engine/src/worlds/view.js'
import { residentCases } from '../multi-world-resident.cases.ts'
import { executionCases } from '../execution-batch.cases.mjs'

// A turn of synchronous sends is one cohort. Never wait for an idle lane, or
// reorder chunks within a packet. A lost lane releases its peers immediately.
export function scheduledPool(width, profile, start, capacity, evidence) {
  let current
  function enqueue(slot) {
    if (!current) {
      current = []
      queueMicrotask(() => {
        current = undefined
      })
    }
    const group = current
    const row = { slot }
    group.push(row)
    return (release) => {
      if (row.done) return
      row.done = true
      row.release = release
      if (profile === 'delayed') {
        if (slot !== 0 || !release) return release?.()
        evidence.delayed++
        setTimeout(release, 4)
      } else if (group.every((r) => r.done)) {
        if (group.length > 1) evidence.reversed++
        for (const r of group.slice().reverse()) r.release?.()
      }
    }
  }
  return createCpuPool(width, capacity * MiB, (slot, receive, fail) => {
    let pending
    let fragments = [],
      remaining = 0
    const port = start(
      (packet) => {
        if (!pending) return receive(packet)
        if (!fragments.length) remaining = packet.size
        fragments.push(packet)
        remaining -= packet.chunk ? packet.chunk.byteLength : packet.size
        if (remaining > 0) return
        const done = pending
        const batch = fragments
        pending = undefined
        fragments = []
        done(() => batch.forEach(receive))
      },
      (err) => {
        pending?.()
        pending = undefined
        fail(err)
      },
    )
    return {
      send(packet, transfer) {
        if (packet.header?.phase === 'run' && packet.header.packet === 0) pending = enqueue(slot)
        port.send(packet, transfer)
      },
      async terminate() {
        pending?.()
        pending = undefined
        await port.terminate()
      },
    }
  })
}

export function villageCases(test, assert, pool) {
  for (const split of [86, 120])
    test('W7 • 100 village histories after splitting at ' + split, async () => {
      const view = worldView(pool(4), 4, true)
      const sync = new Laboratory(split)
      let lab
      try {
        lab = await ResidentLaboratory.open({ mode: 'parallel', pool: view }, split)
        await lab.advance(split)
        sync.advance(split)
        await lab.select([0, 1])
        const further = split === 86 ? 14 : 4
        await lab.advance(further)
        sync.advance(further)
        await lab.select([])
        assert.equal(lab.worlds.length, 100)
        for (const [i, b] of lab.worlds.entries()) {
          assert.equal(b.tick, sync.worlds[i].tick)
          assert.deepEqual(b.state, sync.worlds[i].state)
          assert.deepEqual(b.log, sync.worlds[i].log)
        }
        if (split === 86) {
          const { a, b } = firstDifference(lab.worlds[0], lab.worlds[1])
          assert.deepEqual([a.tick, a.who, a.job, a.at, b.at], [100, 1, 6, 81, 82])
        }
      } finally {
        await lab?.close()
        sync.close()
        await view.close()
      }
    })
}

export function scheduledCases(test, assert, start, capacity, extra) {
  const evidence = { reversed: 0, delayed: 0 }
  for (const profile of ['reverse', 'delayed']) {
    const pool = (width) => scheduledPool(width, profile, start, capacity, evidence)
    const add = (name, run) => test(profile + ' / ' + name, run)
    residentCases(add, assert, (width) => worldView(pool(width), width, true), pool)
    executionCases(add, assert, pool)
    villageCases(add, assert, pool)
    extra?.(add, pool)
  }
  test('physical reply schedule coverage', () => {
    assert(evidence.reversed > 0)
    assert(evidence.delayed > 0)
  })
}
