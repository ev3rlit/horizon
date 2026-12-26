import assert from 'node:assert/strict'
import test from 'node:test'
import { parse, stringify } from 'yaml'
import { z } from 'zod'
import { rows } from '../packages/engine/src/composition/index.js'
import {
  collection as c,
  compare,
  compile,
  execute,
  field,
  inputs,
  math,
  list,
  type Declaration,
} from '../packages/engine/src/operation/index.js'
import { analyzeSequence } from '../packages/engine/src/operation/sequence.js'
import { linkQuery } from '../packages/engine/src/composition/record-query.js'
import { diagnostics, type Inspection } from '../packages/engine/src/operation/optimizer.js'
import { value, problem, mulberry } from './support/operation.js'

const schemas = {
  fleet: z.array(z.object({ hp: z.number() })),
  a: z.array(z.number()),
  b: z.array(z.number()),
}
const { fleet, a, b } = inputs(schemas)
const hp = field<number>('hp')
const data = { fleet: [{ hp: 12 }, { hp: 0 }, { hp: 4 }], a: [3, 0, 3, 1, 2], b: [1, 3, 1] }
const cases = {
  every: c.every(c.map(fleet, hp), (x) => compare.above(x, 0)),
  partition: c.partition(fleet, compare.above(hp, 0)),
  chunk: c.chunk(a, 2),
  zip: c.zip(a, b),
  intersection: c.intersection(a, b),
  difference: c.difference(a, b),
}

function inspect(expr: Declaration, sequences: boolean) {
  let reason: string | undefined
  const settings: Inspection = {
    sequences,
    report(d) {
      if (d.rule === 'sequence') reason = d.reason
    },
  }
  const options = { inputs: schemas, [diagnostics]: settings }
  return { plan: value(compile(expr, options)), reason }
}

test('six root sequence strategies match their expanded documents before and after serialization', () => {
  for (const [name, expr] of Object.entries(cases)) {
    const control = inspect(expr, false)
    assert.equal(control.reason, name)
    const { document } = control.plan
    for (const form of [expr, JSON.parse(JSON.stringify(document)), parse(stringify(document))]) {
      const candidate = inspect(form, true)
      assert.equal(candidate.reason, name)
      assert.deepEqual(candidate.plan.document, document)
      for (const inputs of [
        data,
        { fleet: [], a: [], b: [] },
        { fleet: [{ hp: 1 }], a: [-0, 1], b: [0, 1, 2] },
      ]) {
        const expected = value(execute(control.plan, { inputs }))
        assert.deepEqual(value(execute(candidate.plan, { inputs })), expected, name)
      }
      const bad = { inputs: { ...data, a: [1, NaN], fleet: [{ hp: 0 }, { hp: NaN }] } }
      const failure = problem(execute(control.plan, bad))
      assert.deepEqual(failure.path, ['inputs', 'fleet', 1, 'hp'])
      assert.deepEqual(problem(execute(candidate.plan, bad)), failure)
    }
  }
})

test('edited saved expressions do not inherit a fast path from their original shape', () => {
  const zipped = JSON.parse(JSON.stringify(inspect(cases.zip, false).plan.document))
  const malformed = parse(stringify(zipped))
  malformed.value.in.from.args[1].args.pop()
  for (const sequences of [true, false]) {
    const options = { inputs: schemas, [diagnostics]: { sequences } }
    const failure = problem(compile(malformed, options))
    assert.deepEqual(failure.path, ['value', 'in', 'from', 'args', 1])
  }
  zipped.value.in.by.args.reverse()
  const split = parse(stringify(inspect(cases.partition, false).plan.document))
  split.value.in.fields.failed.by.args[1] = 'pass'
  const partitioned = inspect(split, true)
  assert.notEqual(partitioned.reason, 'partition')
  assert.deepEqual(value(execute(partitioned.plan, { inputs: data })), {
    passed: [data.fleet[0], data.fleet[2]],
    failed: [false],
  })
  const switched = inspect(zipped, true)
  assert.notEqual(switched.reason, 'zip')
  assert.deepEqual(value(execute(switched.plan, { inputs: data })), [
    [1, 3],
    [3, 0],
    [1, 3],
  ])
})

test('a false first result cannot hide the first failing upstream map in every', () => {
  const risky = c.every(c.map(fleet, math.divide(1, hp)), (n) => compare.above(n, 1))
  const original = inspect(risky, false)
  const optimized = inspect(risky, true)
  const binding = { inputs: { ...data, fleet: [{ hp: 12 }, { hp: 0 }, { hp: 0 }] } }
  const failure = problem(execute(original.plan, binding))
  assert.deepEqual(failure.context.rows, [1])
  assert.deepEqual(problem(execute(optimized.plan, binding)), failure)
})
test('every stops at the first false and partition evaluates each row once', () => {
  for (const enabled of [false, true]) {
    for (const [name, expr] of [
      ['every', cases.every],
      ['partition', cases.partition],
    ] as const) {
      const visits: string[] = []
      const settings: Inspection = {
        sequences: { [name]: enabled },
        visit: (stage) => visits.push(stage),
      }
      const options = { inputs: schemas, [diagnostics]: settings }
      const plan = value(compile(expr, options))
      assert.deepEqual(visits, [])
      const binding = { inputs: { ...data, fleet: [{ hp: 0 }, { hp: 4 }, { hp: 11 }] } }
      value(execute(plan, binding))
      const pass = name === 'every' ? ['map', 'some'] : ['partition']
      assert.deepEqual(
        visits,
        enabled
          ? Array(name === 'every' ? 1 : 3)
              .fill(pass)
              .flat()
          : [],
      )
      visits.length = 0
      value(execute(plan, { inputs: { ...data, fleet: [{ hp: 8 }, { hp: 12 }] } }))
      assert.deepEqual(visits, enabled ? [...pass, ...pass] : [])
    }
  }
})

test('missing partition fields keep the original facet error and row', () => {
  for (const expr of [
    c.partition(fleet, (row) => rows.op<boolean>('get', row, 'missing')),
    c.partition(
      c.map(fleet, (row) => rows.op('get', row, 'missing')),
      true,
    ),
  ]) {
    const fast = inspect(expr, true)
    assert.equal(fast.reason, 'partition')
    const failure = problem(execute(inspect(expr, false).plan, { inputs: data }))
    assert.deepEqual(failure.context.rows, [0])
    assert.deepEqual(problem(execute(fast.plan, { inputs: data })), failure)
  }
  const edited = JSON.parse(JSON.stringify(inspect(cases.partition, false).plan.document))
  const { passed, failed } = edited.value.in.fields
  edited.value.in.fields = { failed, passed }
  const restored = inspect(edited, true)
  assert.notEqual(restored.reason, 'partition')
  assert.deepEqual(Object.keys(value(execute(restored.plan, { inputs: data }))), ['failed', 'passed'])
})
test('tracked sequence plans agree with full snapshots and publish the same commits', () => {
  const schema = { ships: z.array(z.object({ id: z.number(), hp: z.number() })) }
  const { ships } = inputs(schema)
  const health = c.map(ships, hp)
  const levels = list(1, 2, 4)
  const table = rows.track([
    { id: 0, hp: 1 },
    { id: 1, hp: 2 },
    { id: 2, hp: 4 },
  ])
  const pairs = [
    c.every(health, (x) => compare.above(x, 0)),
    c.partition(ships, compare.above(hp, 0)),
    c.zip(health, levels),
    c.chunk(health, 2),
    c.intersection(health, levels),
    c.difference(health, levels),
  ].map((expr: Declaration) => {
    const plans = [false, true].map((sequences) => {
      const options = { inputs: schema, [diagnostics]: { sequences } }
      const plan = value(compile(expr, options))
      const session = value(plan.open({ inputs: { ships: table } }))
      const events: unknown[] = []
      session.subscribe((now, before) => events.push([table.revision, before, now]))
      return { plan, session, events }
    })
    return plans
  })
  const random = mulberry(73)
  const mirror = [
    { id: 0, hp: 1 },
    { id: 1, hp: 2 },
    { id: 2, hp: 4 },
  ]
  for (let n = 0; n < 150; n++) {
    const first = mirror[0]
    const next = { id: first.id, hp: Math.floor(random() * 6) }
    if (n % 3 === 0) {
      mirror.shift()
      mirror.push(next)
      table.commit([{ remove: first.id }, { insert: next }])
    } else {
      mirror[0] = next
      table.commit([{ id: first.id, patch: { hp: next.hp } }])
    }
    for (const [control, candidate] of pairs) {
      const expected = value(execute(control.plan, { inputs: { ships: mirror } }))
      assert.deepEqual(candidate.session.read(), expected)
      assert.deepEqual(control.session.read(), expected)
      assert.deepEqual(candidate.events.splice(0), control.events.splice(0))
    }
  }
  const revision = table.revision
  assert.throws(() => table.commit([{ id: 0, patch: { hp: NaN } }]))
  assert.equal(table.revision, revision)
  for (const { events, session } of pairs.flat()) {
    assert.deepEqual(events, [])
    session.dispose()
  }
  table.dispose()
})
test('direct loops enforce outer and inner range bounds before reading any element', () => {
  // Check the linked loops independently of the host data size limit.
  const oversized = new Array(4_000_001)
  Object.defineProperty(oversized, 0, {
    get() {
      throw Error('unexpected read')
    },
  })
  for (const expr of [cases.zip, c.chunk(a, 1), c.chunk(a, 4_000_001)]) {
    const { value, views } = inspect(expr, false).plan.document
    const sequence = analyzeSequence(value, schemas)
    assert.ok(sequence && sequence.kind !== 'every')
    for (const options of [{}, { sequence }]) {
      const session = linkQuery({ value, views }, {}, options).open()
      assert.throws(() => session.read({ a: oversized, b: oversized }), /Range is too long/)
    }
  }
})
