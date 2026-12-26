import assert from 'node:assert/strict'
import test from 'node:test'
import { z } from 'zod'
import { rows } from '../packages/engine/src/composition/index.js'
import {
  collection as c,
  compare,
  compile,
  execute,
  field,
  fields,
  inputs,
  math,
} from '../packages/engine/src/operation/index.js'
import { diagnostics } from '../packages/engine/src/operation/optimizer.js'
import { problem, value } from './support/operation.js'

const schemas = { fleet: z.array(z.object({ id: z.number(), hp: z.number() })) }
const { fleet } = inputs(schemas)
const hp = field<number>('hp')
const living = c.filter(fleet, compare.above(hp, 0))
const separate = fields({ n: c.count(living), health: c.sum(living, hp) })
const together = c.summarize(living, { n: c.count, health: (g) => c.sum(g, hp) })
const data = Array.from({ length: 20000 }, (_, id) => ({ id, hp: id === 0 ? 12 : 4 }))

test('independent measures and a summary agree with a snapshot, rows and a manual total', () => {
  const table = rows.track(data)
  const sessions = [separate, together].map((expr) =>
    value(value(compile(expr, { inputs: schemas })).open({ inputs: { fleet: table } })),
  )
  const unoptimized = {
    inputs: schemas,
    optimize: { share: false, fold: false, fuse: false },
    [diagnostics]: { combine: false },
  }
  const reference = value(compile(separate, unoptimized))
  const legacy = rows.compileQuery({
    value: JSON.parse(JSON.stringify(reference.document.value).replaceAll('input.fleet', 'input')),
  })
  function check(expected: { n: number; health: number }) {
    const snapshot = data.map(({ id }) => table.get(id) as (typeof data)[number])
    const ships = snapshot.filter((s) => s.hp > 0)
    assert.deepEqual({ n: ships.length, health: ships.reduce((n, s) => n + s.hp, 0) }, expected)
    assert.deepEqual(value(execute(reference, { inputs: { fleet: snapshot } })), expected)
    assert.deepEqual(legacy.read(snapshot), expected)
    for (const session of sessions) assert.deepEqual(session.read(), expected)
  }
  check({ n: 20000, health: 80008 })
  table.commit([{ id: 0, patch: { hp: 0 } }])
  check({ n: 19999, health: 79996 })
  table.dispose()
})

test('snapshot and live scan counters distinguish aggregate visits from row reprojections', () => {
  for (const [expr, combine, mode, start, delta] of [
    [separate, false, 'full', 40000, 39998],
    [separate, true, 'incremental', 20000, 1],
    [together, true, 'incremental', 20000, 1],
  ] as const) {
    const table = rows.track(data)
    const settings = { inputs: schemas, [diagnostics]: { combine } }
    const plan = value(compile(expr, settings))
    const snapshot = value(plan.open({ inputs: { fleet: data } }))
    assert.equal(snapshot.statistics().scanned, start)
    snapshot.dispose()
    const session = value(plan.open({ inputs: { fleet: table } }))
    assert.equal(session.mode.kind, mode)
    assert.equal(session.statistics().scanned, start)
    table.commit([{ id: 0, patch: { hp: 0 } }])
    assert.equal(session.statistics().scanned - start, delta)
    table.dispose()
  }
})

test('first cannot skip observable filter calls or a failure on a later row', () => {
  let calls = 0
  const ports = {
    probe: rows.port('query', {}, 1, () => (n: unknown) => {
      calls++
      return Number(n)
    }),
  }
  const predicate = compare.above(rows.op<number>('probe', hp), 0)
  const first = value(compile(c.first(c.filter(fleet, predicate)), { inputs: schemas, ports }))
  const some = value(compile(c.some(fleet, predicate), { inputs: schemas, ports }))
  assert.equal(calls, 0)
  assert.deepEqual(value(execute(first, { inputs: { fleet: data } })), data[0])
  assert.equal(calls, 20000)
  calls = 0
  assert.equal(value(execute(some, { inputs: { fleet: data } })), true)
  assert.equal(calls, 1)
  const inverse = value(compile(c.first(c.map(fleet, math.divide(1, hp))), { inputs: schemas }))
  const error = problem(execute(inverse, { inputs: { fleet: [data[0], { id: 1, hp: 0 }] } }))
  assert.deepEqual(
    [error.code, error.path, error.context?.rows],
    ['operation.failed', ['args', 0, 'by'], [1]],
  )
})
