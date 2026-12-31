import assert from 'node:assert/strict'
import { test } from 'node:test'
import { component, entity, query, operation } from 'everlight-engine'
import * as input from 'everlight-engine/input'
import * as composition from 'everlight-engine/composition'

import type { Result } from 'everlight-engine/result'

function take<T>(r: Result<T>): T {
  if (!r.ok) assert.fail(JSON.stringify(r.error))
  return r.value
}

function fixture() {
  const readers = input.gameQueries('InputQueries')
  const game = composition.game(
    entity.define(
      'Player',
      component.define('Energy', 10),
      composition.when(composition.event('burn'), composition.set('Energy', 9)),
    ),
    entity.define(
      'Car',
      component.define('Driver', 0),
      composition.when(composition.event('board'), composition.set('Driver', composition.payload())),
    ),
    query.select('VehicleOccupancy', ['Driver']),
    readers.declare({ VehicleOccupancy: ['Driver'] }),
  )
  const plan = composition.compileGame(game, { processors: [readers] })
  const run = plan.create()
  const table = run.processor(readers)
  const occupied = operation.collection.some(
    query.rows('VehicleOccupancy', { driver: 'Driver' }),
    operation.compare.equals(operation.field('driver'), input.playerSlot()),
  )
  const drive = input.action('Drive', { type: 'boolean' })
  const controls = input.define({
    actions: [drive],
    contexts: [
      input.context('Vehicle', {
        active: occupied,
        mappings: [input.bind('drive', 'keyboard.KeyW', drive)],
      }),
      input.context('Character', { active: operation.logic.not(occupied), mappings: [] }),
    ],
  })
  const session = take(input.open(take(input.compile(controls)), { trace: true }))
  return { readers, game, run, table, session }
}

test('I07 committed Driver projections preserve every same-tick transition and skip the entire read on Energy', () => {
  const { run, table, session } = fixture()
  const unbind = table.bind(session)
  try {
    const original = run.select.bind(run)
    let selects = 0
    run.select = (name: string) => {
      selects++
      return original(name)
    }
    const observations = [session.contexts().Vehicle]
    for (const value of [1, 2, 1]) {
      run.send('board', value)
      assert.equal(run.tick, 0)
      observations.push(session.contexts().Vehicle)
    }
    assert.deepEqual(observations, [false, true, false, true])
    assert.deepEqual(table.reads(), { VehicleOccupancy: 4 })
    const contexts = session.metrics()['input.context.invalidations']
    const before = selects
    run.send('burn')
    assert.equal(selects, before)
    assert.deepEqual(table.reads(), { VehicleOccupancy: 4 })
    assert.equal(session.metrics()['input.context.invalidations'], contexts)
    assert.deepEqual(
      session
        .trace()
        .filter((t) => t.context === 'Vehicle' && t.active !== null)
        .map((t) => t.dependencies?.VehicleOccupancy),
      [0, 1, 2, 3],
    )
    const raw = { sourceId: 'keyboard', sourceEpoch: 1, channel: 'keyboard.KeyW' }
    take(session.submit({ ...raw, atUs: 1000, sequence: 1, value: true }))
    take(session.submit({ ...raw, atUs: 3000, sequence: 2, value: false }))
    assert.deepEqual(
      take(session.advance(3000)).events.map((e) => [e.actionId, e.phase]),
      [
        ['Drive', 'started'],
        ['Drive', 'triggered'],
        ['Drive', 'completed'],
      ],
    )
  } finally {
    unbind()
    session.close()
    run.dispose()
  }
})

test('I23 visibility loss is unknown, an allowed empty projection stays false and detachment invalidates immediately', () => {
  const { run, table, session } = fixture()
  try {
    const unbind = table.bind(session)
    run.send('board', 1)
    table.visibility('VehicleOccupancy', [])
    assert.deepEqual(session.contexts(), { Vehicle: false, Character: true })
    table.visibility('VehicleOccupancy', false)
    assert.deepEqual(session.contexts(), { Vehicle: null, Character: null })
    const count = table.reads()
    run.send('board', 2)
    run.send('board', 1)
    assert.deepEqual(table.reads(), count)
    table.visibility('VehicleOccupancy', null)
    assert.deepEqual(session.contexts(), { Vehicle: true, Character: false })
    unbind()
    assert.deepEqual(session.contexts(), { Vehicle: null, Character: null })
    unbind()
    const again = table.bind(session)
    assert.deepEqual(session.contexts(), { Vehicle: true, Character: false })
    again()
  } finally {
    run.dispose()
    session.close()
  }
})

test('I07 unregistered queries, undeclared fields and denied game reads fail at link time', () => {
  const { game, run, session } = fixture()
  try {
    const restricted = input.gameQueries('InputQueries', { reads: [] })
    assert.throws(() => composition.compileGame(game, { processors: [restricted] }))
    const sources = input.gameQueries('Extra')
    const invalid: Record<string, string[]>[] = [
      { Missing: ['Driver'] },
      { VehicleOccupancy: ['Energy'] },
    ]
    for (const declaration of invalid) {
      const bad = composition.game(
        query.select('VehicleOccupancy', ['Driver']),
        sources.declare(declaration),
      )
      assert.throws(() => composition.compileGame(bad, { processors: [sources] }))
    }
  } finally {
    run.dispose()
    session.close()
  }
})
