import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { stringify } from 'yaml'
import { declarationReader } from '../packages/engine/src/authoring'
import {
  at,
  component,
  emit,
  entity,
  event,
  every,
  game,
  increment,
  ok,
  payload,
  ref,
  seconds,
  when,
  type Result,
} from '../packages/engine/src/composition'
import { sqliteStore } from '../packages/engine/src/persistence/sqlite'
import { asset, chunk, compileStreaming, grid, meters, streaming, type Chunk } from '../packages/engine/src/streaming'

function value<T>(result: Result<T>) {
  if (!result.ok) assert.fail(JSON.stringify(result.error))
  return result.value
}

test('A walking route through a sparse map matches a full scan and an independent ledger across SQLite reopen', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'everlight-stream-'))
  const file = join(directory, 'trail.sqlite')
  let db = new DatabaseSync(file)
  try {
    const cells: Chunk[] = []
    for (let x = -4; x <= 4; x++)
      for (let z = -3; z <= 3; z++) {
        if ((x - z) % 5 === 0) continue
        cells.push(chunk('area' + cells.length, x, z, asset('store')))
      }
    const route = streaming('Crossing', grid(meters(8), 1), cells)
    const plan = declarationReader(compileStreaming).yaml(stringify(route))
    const market = game(
      entity(
        'Pier',
        component('trade', 0),
        component('age', 0),
        when(at(seconds(0)), emit('opening')),
        when(every(seconds(0.5)), increment('age', 1)),
        when(event('order'), increment('trade', payload())),
      ),
    )
    const ledger = new Map<string, { trade: number; frames: number }>()
    let loads = 0
    function open() {
      return plan.open(value(sqliteStore(db)), {
        load: async (id) => {
          assert.equal(id, 'store')
          loads++
          return ok(market)
        },
      })
    }
    let world = open(),
      expectedLoads = 0,
      peak = 0
    const steps = cells.concat(
      [...cells].reverse(),
      cells.filter((_, i) => i % 2 === 0),
    )
    for (const [i, pos] of steps.entries()) {
      if (i > 0 && i % 32 === 0) {
        value(await world.suspend())
        db.close()
        db = new DatabaseSync(file)
        world = open()
      }
      const x = pos.x * 8 + (i % 2 === 0 ? 0 : 7.9999),
        z = pos.z * 8
      // Brute force intersection of half-open cell intervals and the 3x3 window.
      const selected: Chunk[] = cells.filter(
        (cell) =>
          x >= (cell.x - 1) * 8 && x < (cell.x + 2) * 8 && z >= (cell.z - 1) * 8 && z < (cell.z + 2) * 8,
      )
      const ids = selected.map((cell) => cell.id)
      const entries = ids.filter((id) => !world.active.includes(id))
      expectedLoads += entries.length
      const move = value(await world.focus(x, z))
      assert.deepEqual(move.active, ids)
      assert.deepEqual(move.entered, entries)
      assert.deepEqual(
        move.resumed,
        entries.filter((id) => ledger.has(id)),
      )
      assert.deepEqual(
        world.drain().map((e) => e.chunk),
        entries.filter((id) => !ledger.has(id)),
      )
      assert.deepEqual(
        world.query('age', 'trade'),
        ids.map((chunk) => ({ chunk, entity: 'Pier' })),
      )
      peak = Math.max(peak, ids.length)
      for (const id of ids) {
        const state = ledger.get(id) ?? { trade: 0, frames: 0 }
        const local = value(world.get(id))
        if (id === pos.id) {
          const order = 1 + (i % 7)
          state.trade += order
          value(local.send('order', order, 'Pier'))
        }
        state.frames++
        value(local.advanceTo(state.frames / 4))
        assert.equal(value(local.read(ref('Pier', 'age'))), Math.floor(state.frames / 2))
        assert.equal(value(local.read(ref('Pier', 'trade'))), state.trade)
        ledger.set(id, state)
      }
    }
    assert.ok(peak <= 9)
    assert.equal(loads, expectedLoads)
    assert.equal(ledger.size, cells.length)
    value(await world.suspend())
    assert.equal(world.query('age').length, 0)
    const rows = db.prepare('SELECT slot, data FROM everlight_saves ORDER BY slot').all()
    assert.equal(rows.length, cells.length)
    for (const row of rows) {
      const data = JSON.parse(String(row.data))
      assert.equal(row.slot, 'stream.Crossing/' + data.slot)
      const expected = ledger.get(data.slot)!
      assert.equal(data.snapshot.tick, expected.frames * 250000)
      assert.deepEqual(data.snapshot.base, [expected.trade, Math.floor(expected.frames / 2)])
    }
  } finally {
    db.close()
    rmSync(directory, { recursive: true, force: true })
  }
})
