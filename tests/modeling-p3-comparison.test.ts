import assert from 'node:assert/strict'
import test from 'node:test'
import {
  readModelInputs,
  observeModel,
  compareModelEvaluations,
  openModelSource,
  type ModelInputs,
  type ModelFact,
} from '../packages/engine/src/modeling/index.js'
import { armorSource } from '../examples/procedural-modeling/armor.js'
import { problem, value } from './support/operation.js'

const scope = { id: 'A/armor', generation: 2 }
const cut = {
  scope,
  request: 8,
  baseRevision: 0,
  definition: 'workshop@1',
  assets: [],
  quality: 'full',
  precision: 'cpu64',
  seed: 42,
  stamps: ['length', 'faces'].map((name, i) => ({
    scope,
    source: [name],
    clock: 'author',
    revision: 2 - i,
    at: 2,
  })),
}
function snapshot() {
  return { cut, values: { length: 18, faces: ['top', 'bottom', 'left', 'right', 'front', 'back'] } }
}
test('P3-A: immutable inputs require one observation instant, generation and the requested per-source revisions', () => {
  const raw = snapshot()
  const read = value(readModelInputs(cut, raw))!
  raw.values.faces.splice(0, 3)
  assert.equal(read.values.faces.length, 6)
  assert.ok(Object.isFrozen(read.values.faces))
  assert.equal(value(readModelInputs(cut)), undefined)
  assert.equal(value(readModelInputs(cut, { cut, values: { length: 18 } })), undefined)
  for (const patch of [
    { scope: { ...scope, generation: 3 } },
    { at: 1 },
    { clock: 'other' },
    { source: ['length'] },
  ]) {
    const mixed = { ...cut, stamps: [cut.stamps[0], { ...cut.stamps[1], ...patch }] }
    assert.equal(problem(readModelInputs(mixed, { ...raw, cut: mixed })).code, 'model.inputCut')
  }
  const other = { ...cut, stamps: cut.stamps.map((stamp) => ({ ...stamp, revision: 4 })) }
  assert.equal(problem(readModelInputs(cut, { ...raw, cut: other })).code, 'model.inputCut')
  let accessed = false
  const unsafe = {
    get values() {
      accessed = true
      return {}
    },
    cut,
  }
  assert.equal(problem(readModelInputs(cut, unsafe)).code, 'declaration.value')
  assert.equal(accessed, false)
})

const width = (n: number): ModelFact => ({ path: ['width'], value: [n], unit: 'm' })
const result = (facts: ModelFact[], input: ModelInputs = snapshot()) =>
  value(observeModel(input, [], facts))
test('P3-A: do not compare distinct inputs, accept an in-tolerance length but detect stale 2 reissued as 3', () => {
  const full = result([width(3)])
  const compare = (next?: typeof full) => value(compareModelEvaluations(full, next))
  assert.deepEqual(compare(), { status: 'deferred', reason: 'missing' })
  assert.deepEqual(
    compare(result([width(3)], { cut, values: { length: 17, faces: snapshot().values.faces } })),
    { status: 'deferred', reason: 'input' },
  )
  for (const patch of [
    { precision: 'cpu32' },
    { quality: 'lod1' },
    { definition: 'workshop@2' },
    { seed: 43 },
    { assets: [{ id: 'deck', version: '2' }] },
  ])
    assert.equal(
      compare(result([width(3)], { ...snapshot(), cut: { ...cut, ...patch } })).status,
      'deferred',
    )
  assert.deepEqual(compare(result([width(3 + 1e-6)])), { status: 'match' })
  assert.deepEqual(compare(result([width(2)])), {
    status: 'different',
    path: ['facts', 'width', 0],
    unit: 'm',
    tolerance: 1e-5,
    expected: 3,
    actual: 2,
  })
  assert.equal(problem(observeModel(snapshot(), [], [width(NaN)])).code, 'declaration.value')
})

test('P3-B: compare every part, face and corner by source, irrespective of physical prototype identity', () => {
  const { parts } = value(openModelSource(armorSource('query')))
  const full = value(observeModel(snapshot(), parts, []))
  assert.equal(full.shapes.length, 1)
  const copy = parts.map((part) => structuredClone(part))
  const observe = () => value(observeModel(snapshot(), copy, []))
  const compare = () => value(compareModelEvaluations(full, observe()))
  assert.equal(observe().shapes.length, 2)
  assert.equal(compare().status, 'match')
  const second = copy[1]
  const mutate = (which: 'uv' | 'parents') => {
    const solid = second.solid
    const faces = solid.faces.map((f, i) =>
      i !== 0
        ? f
        : which === 'uv'
          ? { ...f, uv: f.uv.map(([u, v]) => [u + 0.1, v] as const) }
          : { ...f, parents: [['different']] },
    )
    copy[1] = { ...second, solid: { ...solid, faces } }
    const diff = compare()
    assert.ok(diff.status === 'different')
    assert.deepEqual(diff.path.slice(0, 5), ['parts', 'starboard', 'solid', 'faces', 0])
  }
  mutate('uv')
  mutate('parents')
  copy[1] = { ...second, role: 'overlay' }
  assert.equal(compare().status, 'different')
  copy[1] = copy[0]
  assert.equal(problem(observeModel(snapshot(), copy, [])).code, 'model.duplicateId')
})

test('P3: ordered diagnostics and keys are exact, measurement tolerances are unit-specific', () => {
  const diag = (face: string): ModelFact => ({
    path: ['roof'],
    unit: 'exact',
    value: { error: 'model.retargeted', key: ['plate', 'face', face] },
  })
  assert.equal(
    value(compareModelEvaluations(result([diag('+Y')]), result([diag('+X')]))).status,
    'different',
  )
  for (const unit of ['m2', 'm3', 'rad', 'normalized'] as const) {
    const fact = (n: number): ModelFact => ({ unit, path: ['amount'], value: [n] })
    assert.equal(
      value(compareModelEvaluations(result([fact(0)]), result([fact(5e-6)]))).status,
      unit === 'rad' ? 'different' : 'match',
    )
    assert.equal(
      value(compareModelEvaluations(result([fact(0)]), result([fact(5e-5)]))).status,
      unit === 'm2' || unit === 'm3' ? 'match' : 'different',
    )
  }
})
