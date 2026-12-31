// Read this file on stdin to repeat the same checks outside the source tree.
import assert from 'node:assert/strict'
import { z } from 'zod'
import * as operation from 'everlight-engine/operation'
import * as composition from 'everlight-engine/composition'

const inputs = { t: z.number() }
const { t } = operation.inputs(inputs)
const wave = operation.math.sin(t)
const direct = operation.math.multiply(2, wave)
const twice = operation.partial(operation.math.multiply, 2)
const vector = operation.vector.length(operation.vector.vec2(t, 4))
function link(expr, extra = {}) {
  const result = operation.compile(expr, { inputs, ...extra })
  assert.ok(result.ok, JSON.stringify(result.error))
  return result.value
}
function problem(result, phase, code, path) {
  assert.equal(result.ok, false)
  assert.deepEqual([result.error.phase, result.error.code, result.error.path], [phase, code, path])
}
const run = (plan, t) => operation.execute(plan, { inputs: { t } })
const saved = (expr) => JSON.parse(JSON.stringify(link(expr).document))
const doc = saved(direct)
// Also round-trip a partially applied declaration before its final argument is known.
let built = 0
const scaleSine = operation.lambda(['k', 'x'], ({ k, x }) => {
  built++
  return operation.math.multiply(k, operation.math.sin(x))
})
const byTwo = JSON.parse(JSON.stringify(operation.partial(scaleSine, 2)))
assert.deepEqual(byTwo.parameters, ['x'])
assert.deepEqual(byTwo.bound, { k: 2 })
for (const expr of [
  direct,
  operation.pipe(wave, (x) => operation.math.multiply(2, x)),
  twice(wave),
  operation.curry(operation.math.multiply, 2)(2)(wave),
  doc,
  operation.invoke(byTwo, t),
  operation.curry(scaleSine)(2)(t),
]) {
  const plan = link(expr)
  assert.deepEqual(plan.document, doc)
  assert.deepEqual(run(plan, Math.PI / 2), { ok: true, value: 2 })
  problem(run(plan, 'bad'), 'validation', 'schema.invalid', ['inputs', 't'])
  assert.equal(run(link(operation.math.add(plan.document.value, 1)), Math.PI / 2).value, 3)
}
assert.equal(built, 1)

// A string with the name of a port is a literal. Only the middle revision uses it.
const height = operation.fields({ height: direct, label: 'model_vector_vec2' })
const both = operation.fields({ height: direct, label: 'model_vector_vec2', distance: vector })
for (const expr of [direct, vector, height, both, height]) {
  const plan = link(saved(expr))
  const result = run(plan, 3)
  assert.ok(result.ok)
  assert.deepEqual(plan.explain().ports, [])
  if (expr === vector) assert.equal(result.value, 5)
  if (expr === both || expr === height) {
    assert.equal(result.value.label, 'model_vector_vec2')
    assert.equal(result.value.height, 2 * Math.sin(3))
    assert.equal(result.value.distance, expr === both ? 5 : undefined)
  }
  console.log(JSON.stringify(plan.explain()), result.value)
}
const dead = operation.logic.choose(true, operation.math.multiply(2, 3), vector)
assert.equal(link(dead).explain().optimizations.folded, 2)
assert.equal(run(link(dead), 3).value, 6)
const invalid = operation.logic.choose(true, 6, { ...wave, version: 2 })
problem(operation.compile(invalid, { inputs }), 'compile', 'operation.version', ['args', 2])
problem(
  operation.compile(direct, { inputs, algebra: composition.algebra() }),
  'compile',
  'operation.missing',
  ['args', 1],
)
const duplicate = composition.rows.port('query', {}, 2, () => () => [0, 0])
problem(
  operation.compile(vector, { inputs, ports: { model_vector_vec2: duplicate } }),
  'compile',
  'operation.duplicate',
  ['ports', 'model_vector_vec2'],
)

const div = operation.math.divide(1, t)
const nested = operation.math.add(2, div)
for (const [expr, path] of [
  [div, []],
  [saved(div), ['value']],
  [nested, ['args', 1]],
  [saved(nested), ['value', 'args', 1]],
])
  problem(run(link(expr), 0), 'runtime', 'operation.failed', path)

const counts = { opens: 0, reads: 0, checks: 0 }
const probe = composition.rows.port('query', {}, 1, () => {
  counts.opens++
  return (n) => {
    counts.reads++
    return n
  }
})
const plan = link(operation.logic.choose(true, 6, composition.rows.op('probe', t)), {
  ports: { probe },
  inputs: {
    t: z.number().refine((n) => {
      counts.checks++
      return n >= 0
    }),
  },
})
assert.deepEqual(plan.explain().ports, [])
assert.deepEqual(counts, { opens: 0, reads: 0, checks: 0 })
assert.equal(run(plan, 2).value, 6)
assert.deepEqual(counts, { opens: 1, reads: 0, checks: 1 })
problem(run(plan, -1), 'validation', 'schema.invalid', ['inputs', 't'])
assert.deepEqual(counts, { opens: 2, reads: 0, checks: 2 })

let n = 2
const original = link(div)
const left = original.open({ inputs: { t: () => n } }).value
const right = original.open({ inputs: { t: 4 } }).value
n = 0
assert.equal(left.refresh().ok, false)
assert.equal(left.read(), 0.5)
n = 5
assert.equal(left.refresh().value, 0.2)
assert.equal(right.read(), 0.25)
console.log(counts, left.statistics().evaluations, right.statistics().evaluations)
left.dispose()
right.dispose()
