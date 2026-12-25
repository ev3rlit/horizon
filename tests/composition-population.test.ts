import test from 'node:test'
import assert from 'node:assert/strict'
import {
  compileGame,
  compileGameResult,
  component,
  derive,
  entity,
  event,
  game,
  gameResult,
  gameSchema,
  increment,
  matching,
  ref,
  restoreGame,
  spawn,
  system,
  when,
} from '../packages/engine/src/composition'
import { declarationWriter } from '../packages/engine/src/authoring'
import { readSave } from '../packages/engine/src/persistence'

test('Crossing the previous population boundary preserves handles, event routing, structural edits and saves', () => {
  const station = (i: number) => entity('Station' + i, component('level', i))
  const rows = Array.from({ length: 8192 }, (_, i) => station(i))
  const wind = system('Wind', matching('level'), when(event('rise'), increment('level', 1)))
  const run = compileGame(game(rows, wind)).create()
  const first = run.handle('Station0')
  const added = run.edit(spawn(station(8192)))
  assert.ok(added.ok)
  run.send('rise', 1, first)
  run.send('rise', 1, 'Station8192')
  const saved = readSave(
    JSON.parse(
      JSON.stringify({
        kind: 'everlight.save',
        version: 1,
        id: 'weather',
        slot: 'A',
        gameVersion: 1,
        revision: 1,
        snapshot: run.snapshot(),
      }),
    ),
  )
  const restored = restoreGame(saved.snapshot)
  assert.equal(restored.read(ref('Station8192', 'level')), 8193)
  assert.equal(restored.read(ref('Station0', 'level')), 1)
  assert.deepEqual(restored.handle('Station8192'), run.handle('Station8192'))
  assert.equal(restored.query('level').length, 8193)
  assert.deepEqual(restored.handle('Station0'), first)
  for (const sim of [run, restored]) sim.dispose()
})

test('Entity rows have independent budgets across composition, JSON export and validation', () => {
  const population = Array.from({ length: 10000 }, (_, i) =>
    entity(
      'Sensor' + i,
      component('air', i),
      derive('a', ref('air')),
      derive('b', ref('a')),
      derive('c', ref('b')),
    ),
  )
  const result = gameResult(population)
  assert.ok(result.ok)
  const linked = game(result.value)
  const copy = gameResult(result)
  assert.ok(copy.ok)
  assert.equal(copy.value.entities.length, 10000)
  assert.ok(!declarationWriter('json')(linked).ok)
  const json = declarationWriter('json', { maxBytes: 16 * 1024 ** 2 })(linked)
  assert.ok(json.ok)
  const last = ref('Sensor9999', 'c')
  const sim = compileGame(JSON.parse(json.value)).create()
  assert.equal(sim.read(last), 9999)
  sim.dispose()
  const schema = gameSchema.toJSONSchema().properties?.entities
  assert.ok(schema && typeof schema === 'object' && !('maxItems' in schema))
})

test('Population validation retains paths, per-row budgets, getter and sparse array guards', () => {
  const rows = Array.from({ length: 8193 }, (_, i) => entity('Row' + i))
  const check = (entities: unknown, code: string, path: (string | number)[]) => {
    const r = compileGameResult({ version: 1, entities, systems: [] })
    assert.ok(!r.ok)
    assert.equal(r.error.code, code)
    assert.deepEqual(r.error.path, ['entities', ...path])
  }
  check([...rows, rows[0]], 'composition.invalid', [8193, 'id'])
  const cyclic: unknown[] = [...rows]
  cyclic.push({ bad: cyclic })
  check(cyclic, 'declaration.cycle', [8193, 'bad'])
  check([...rows, { bad: new Array(250001).fill(1) }], 'declaration.limit', [8193, 'bad'])
  check(new Array(0xffffffff), 'declaration.limit', [])
  let hits = 0
  Object.defineProperty(rows, 8192, {
    get() {
      hits++
      return null
    },
  })
  check(rows, 'declaration.value', [8192])
  assert.equal(hits, 0)
})
