import { test } from 'node:test'
import assert from 'node:assert/strict'
import { z } from 'zod'
import {
  component,
  entity,
  library,
  defineFeature,
  defineFeatureResult,
  EngineFault,
  errorSchema,
  issue,
  err,
  ok,
  type Result,
  type Entity,
} from '../packages/engine/src/composition'
import { compileScenarioResult, scenario } from '../packages/engine/src/scenario'
import { clock, instant } from '../packages/engine/src/chrono'
import { rows, openCatalogs } from '../packages/engine/src/game-data'
import catalog from '../works/data/catalog.json' with { type: 'json' }

const unavailable = issue('supply.unavailable', {
  kind: 'rejection',
  phase: 'compile',
  path: ['id'],
  context: { depot: 'north' },
  cause: issue('road.closed', { phase: 'compile', path: ['id'] }),
})
const carrier = defineFeatureResult(z.object({ id: z.string() }), ({ id }) =>
  id === 'Porter' ? err(unavailable) : ok(entity(id, component('stock', 1))),
)
const market = library({ carrier })
const order = {
  version: 1,
  compose: [market.use('carrier', { id: 'Scout' }), market.use('carrier', { id: 'Porter' })],
}

test('A feature can return data directly and its registered call preserves the complete cause', () => {
  assert.deepEqual(carrier({ id: 'Porter' }), err(unavailable))
  assert.deepEqual(carrier({ id: 'Scout' }), ok(entity('Scout', component('stock', 1))))
  const result = market.expandResult(order)
  if (result.ok) assert.fail('order should fail')
  assert.deepEqual(
    result.error,
    issue('feature.expand', {
      kind: 'rejection',
      phase: 'compile',
      path: ['compose', 1, 'options'],
      context: { use: 'carrier' },
      cause: unavailable,
    }),
  )
  assert.deepEqual(errorSchema.parse(JSON.parse(JSON.stringify(result.error))), result.error)
  assert.throws(
    () => market.expand(order),
    (e: unknown) => e instanceof EngineFault && e.data.code === 'feature.expand',
  )
  assert.deepEqual(
    market.expandResult({ ...order, compose: order.compose.slice(0, 1) }),
    ok([entity('Scout', component('stock', 1))]),
  )
})

test('A feature failure in a fan-out retains the query, row and relative cause path', () => {
  const request = scenario(
    { clock: clock(instant('2026-12-19T00:00:00Z')), schemaVersion: 1 },
    market.from('carrier', rows('travellers')),
  )
  const result = compileScenarioResult(request, { data: openCatalogs(catalog), features: market })
  if (result.ok) assert.fail()
  assert.deepEqual(result.error.path, ['compose', 0, 'from', 1])
  assert.deepEqual(result.error.cause, unavailable)
})

test('A legacy throwing expansion is called once and wrapped at its declaration', () => {
  let calls = 0
  const service = library({
    order: defineFeature(z.object({}), () => {
      calls++
      throw Error('depot offline')
    }),
  })
  const result = service.expandResult({ version: 1, compose: [{ use: 'order', options: {} }] })
  if (result.ok) assert.fail()
  assert.equal(calls, 1)
  assert.equal(result.error.code, 'feature.expand')
  assert.deepEqual(result.error.path, ['compose', 0, 'options'])
  assert.equal(result.error.cause?.message, 'depot offline')
  assert.equal(result.error.cause?.code, 'feature.failed')
  assert.doesNotMatch(JSON.stringify(result), /stack|node:internal/)
})

test('Invalid plugin results cannot inject a stack, host objects, or cyclic data', () => {
  const cycle: unknown[] = []
  cycle.push(cycle)
  for (const value of [
    null,
    {},
    { ok: false, error: { ...unavailable, stack: 'not public' } },
    { ok: true, value: cycle },
    { ok: true, value: new Date() },
    { ok: true, value: 1, error: unavailable },
  ]) {
    const plugin = defineFeatureResult(z.object({}), () => value as Result<Entity>)
    const result = library({ plugin }).expandResult({
      version: 1,
      compose: [{ use: 'plugin', options: {} }],
    })
    if (result.ok) assert.fail()
    assert.equal(result.error.kind, 'invariant')
    assert.equal(result.error.cause?.code, 'feature.invalidResult')
    assert.doesNotMatch(JSON.stringify(result), /not public|stack/)
  }
})

test('Validation keeps multiple feature option paths without retrying successful expansions', () => {
  let calls = 0
  const shelf = library({
    load: defineFeature(z.object({ amount: z.number().positive() }), ({ amount }) => {
      calls++
      return amount
    }),
  })
  const result = shelf.expandResult({
    version: 1,
    compose: [1, 0, -2].map((amount) => shelf.use('load', { amount })),
  })
  if (result.ok) assert.fail()
  assert.equal(result.error.code, 'schema.invalid')
  assert.equal(calls, 1)
  assert.deepEqual(
    (result.error.context.issues as { path: unknown[] }[]).map((x) => x.path),
    [
      ['compose', 1, 'options', 'amount'],
      ['compose', 2, 'options', 'amount'],
    ],
  )
})
