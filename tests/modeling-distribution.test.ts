import assert from 'node:assert/strict'
import test from 'node:test'
import { resolveModelSites, type ModelSite } from '../packages/engine/src/modeling/index.js'
import { value, problem } from './support/operation.js'

const row = (i: number, x: number, priority = 1): ModelSite => ({
  key: ['plate', String(i)],
  x,
  z: 0,
  i,
  j: 0,
  priority,
})
const rules = { cut: 'v1', regions: ['l', 'r'], spacing: 0.5, budget: 1 }
const a = row(2, 0),
  b = row(3, 0.375),
  c = row(10, 0.75)
const left = { id: 'l', cut: rules.cut, candidates: [a, b] }
const right = { id: 'r', cut: rules.cut, candidates: [c] }
const resolve = (candidates: ModelSite[]) =>
  value(resolveModelSites([{ ...left, candidates }], { ...rules, regions: ['l'] }))
test('Site winners cross region boundaries, and a rejected centre cannot suppress a later neighbour', () => {
  const got = value(resolveModelSites([right, left], rules))
  assert.deepEqual(got, value(resolveModelSites([left, right], rules)))
  assert.deepEqual(
    got.map((r) => r.reason),
    ['selected', 'spacing', 'budget'],
  )
  assert.deepEqual(got[1].blockedBy, a.key)
  assert.equal(got[1].distance, 0.375)
  for (const order of [
    [a, b, c],
    [c, b, a],
    [a, c, b],
    [c, a, b],
    [b, c, a],
    [b, a, c],
  ])
    assert.deepEqual(
      resolve(order).map((d) => d.site.i),
      [2, 3, 10],
    )
  assert.deepEqual(
    resolve([a, b, { ...c, priority: 2 }]).map((d) => d.reason),
    ['selected', 'budget', 'spacing'],
  )
  assert.equal(resolve([a, row(10, 0.5)])[1].reason, 'budget')
  assert.equal(resolve([a, row(10, 0.5 - 1e-9)])[1].reason, 'spacing')
  assert.deepEqual(
    resolve([{ ...a, excluded: 'outside' }, b, { ...c, excluded: 'forbidden' }]).map((r) => r.reason),
    ['outside', 'selected', 'forbidden'],
  )
  assert.deepEqual(resolve([]), [])
  assert.equal(resolve([{ ...a, key: ['z'] }, a])[0].site.key[0], 'plate')
})
test('Incomplete or mixed cuts and duplicate addresses fail the whole batch', () => {
  assert.equal(problem(resolveModelSites([left], rules)).code, 'model.incomplete')
  assert.equal(problem(resolveModelSites([left, { ...right, cut: 'v2' }], rules)).code, 'model.inputCut')
  assert.equal(
    problem(resolveModelSites([left, { ...right, candidates: [a] }], rules)).code,
    'model.duplicateKey',
  )
  assert.equal(problem(resolveModelSites([left, left], rules)).code, 'model.regions')
})
