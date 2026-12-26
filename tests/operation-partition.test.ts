import assert from 'node:assert/strict'
import test from 'node:test'
import { z } from 'zod'
import { rows } from '../packages/engine/src/composition/index.js'
import {
  collection as c,
  compile,
  execute,
  field,
  fields,
  inputs,
  list,
  lookup,
  type Operation,
} from '../packages/engine/src/operation/index.js'
import { value, problem } from './support/operation.js'

const schemas = { tasks: z.array(z.object({ id: z.number(), ready: z.boolean() })) }
const { tasks } = inputs(schemas)
const ready = field<boolean>('ready')
const good = { id: 1, ready: true },
  bad = { id: 2, ready: false }
test('partition preserves multiplicity and its named results compose into grouped reports', () => {
  const split = c.partition(tasks, ready)
  const passed = lookup(split, 'passed')
  const ids: Operation<number[]> = c.map(passed, field<number>('id'))
  const groups = c.groupBy(lookup(split, 'failed'), { id: field('id') }, { n: c.count })
  const plan = value(compile(fields({ split, ids, groups }), { inputs: schemas }))
  for (const all of [[], [good], [bad], [bad, good, good, bad]]) {
    const run = value(execute(plan, { inputs: { tasks: all } }))
    assert.deepEqual(run.split, {
      passed: all.filter((t) => t.ready),
      failed: all.filter((t) => !t.ready),
    })
    assert.deepEqual(
      run.ids,
      run.split.passed.map((t) => t.id),
    )
    assert.deepEqual(run.groups, run.split.failed.length ? [{ id: 2, n: run.split.failed.length }] : [])
  }
})
test('partition reads its predicate once per row even without automatic sharing', () => {
  for (const share of [false, true]) {
    const calls: number[] = []
    const ports = {
      check: rows.port('query', {}, 1, () => (n: unknown) => {
        calls.push(Number(n))
        return Number(n) > 0
      }),
    }
    const source = list(2, 0, 1)
    const expr = c.partition(source, (n) => rows.op<boolean>('check', n))
    const plan = value(compile(expr, { ports, optimize: { share } }))
    assert.deepEqual(value(execute(plan, {})), { passed: [2, 1], failed: [0] })
    assert.deepEqual(calls, [2, 0, 1])
  }
})
test('a middle-row predicate error reports the original row and does not classify later rows', () => {
  const calls: unknown[] = []
  const ports = {
    check: rows.port('query', {}, 1, () => (n: unknown) => {
      calls.push(n)
      if (n === 0) throw Error('blocked')
      return true
    }),
  }
  const expr = c.partition(list(4, 0, 9), (n) => rows.op<boolean>('check', n))
  const error = problem(execute(value(compile(expr, { ports })), {}))
  assert.deepEqual(error.context.rows, [1])
  assert.deepEqual(calls, [4, 0])
})
