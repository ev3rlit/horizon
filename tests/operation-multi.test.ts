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
import { EngineFault } from '../packages/engine/src/result.js'
import { value, problem } from './support/operation.js'

const schemas = { fleet: z.array(z.object({ id: z.number(), hp: z.number() })) }
const { fleet } = inputs(schemas)
const hp = field<number>('hp')
const living = c.filter(fleet, compare.above(hp, 0))
const n = c.count(living),
  health = c.sum(living, hp),
  max = c.max(living, hp)
const three = fields({ n, health, max })
test('independent measures have one scan and one reprojection after the first ship sinks', () => {
  const plan = value(compile(three, { inputs: schemas }))
  const data = Array.from({ length: 20000 }, (_, id) => ({ id, hp: id ? 4 : 12 }))
  const table = rows.track(data)
  const full = value(plan.open({ inputs: { fleet: data } }))
  const live = value(plan.open({ inputs: { fleet: table } }))
  assert.equal(full.statistics().scanned, 20000)
  assert.deepEqual(live.read(), full.read())
  assert.equal(live.mode.kind, 'incremental')
  assert.equal(live.statistics().scanned, 20000)
  table.commit([{ id: 0, patch: { hp: 0 } }])
  assert.equal(live.statistics().scanned, 20001)
  assert.deepEqual(live.read(), { n: 19999, health: 79996, max: 4 })
  full.dispose()
  table.dispose()
})

test('all sixteen modes retain authored errors and duplicate measures independently of view sharing', () => {
  const expr = fields({
    n,
    'avg.hp': c.avg(living, hp),
    health,
    max,
    again: health,
    lowest: c.min(living, hp),
  })
  const high = Number.MAX_VALUE
  const overflow = [
    { id: 0, hp: high },
    { id: 1, hp: high },
  ]
  const options = { inputs: schemas, [diagnostics]: { multi: false } }
  const base = value(compile(expr, options))
  const expected = problem(execute(base, { inputs: { fleet: overflow } }))
  assert.deepEqual(expected.path, ['fields', 'avg.hp', 'args', 0])
  for (let m = 0; m < 16; m++) {
    const multi = !!(m & 8)
    const settings = {
      inputs: schemas,
      optimize: { share: !!(m & 1), fuse: !!(m & 2), fold: !!(m & 4) },
      [diagnostics]: { multi },
    }
    const plan = value(compile(expr, settings))
    const control = { ...settings, [diagnostics]: { multi: !multi } }
    assert.deepEqual(plan.document, value(compile(expr, control)).document)
    assert.deepEqual(problem(execute(plan, { inputs: { fleet: overflow } })), expected)
    const table = rows.track([overflow[0]])
    const live = value(plan.open({ inputs: { fleet: table } }))
    assert.equal(live.mode.kind, multi ? 'incremental' : 'full')
    const before = live.read()
    let calls = 0
    live.subscribe(() => calls++)
    assert.throws(
      () => table.commit([{ insert: overflow[1] }]),
      (e) => {
        assert.ok(e instanceof EngineFault)
        assert.deepEqual(e.data, expected)
        return true
      },
    )
    assert.deepEqual([calls, table.revision, live.read()], [0, 0, before])
    table.commit([{ remove: 0 }])
    assert.deepEqual(live.read(), { n: 0, 'avg.hp': null, health: 0, max: null, again: 0, lowest: null })
    table.dispose()
  }
  assert.ok(value(compile(fields({ n, health }), options)).explain().incremental.fleet.eligible)
})

test('unsupported consumers, mixed sources, computed metrics and clocks keep the original strategy', () => {
  for (const expr of [
    fields({ n, health, max, first: c.first(living) }),
    fields({ n, health, max: c.max(fleet, hp) }),
    fields({ n, health, max, twice: c.sum(living, math.multiply(hp, 2)) }),
    fields({ n, health, max, values: c.distinct(living, hp) }),
  ]) {
    assert.equal(value(compile(expr, { inputs: schemas })).explain().incremental.fleet.eligible, false)
  }
  let ticks = 0
  const table = rows.track([{ id: 0, hp: 1 }])
  const session = value(
    value(compile(three, { inputs: schemas })).open({ inputs: { fleet: table }, tick: () => ++ticks }),
  )
  assert.equal(session.mode.kind, 'full')
  table.commit([{ remove: 0 }])
  assert.equal(ticks, 2)
  table.dispose()
})
