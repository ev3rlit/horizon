// node --import tsx tests/operation-compat.mjs /path/to/v2/dist/core/operation/index.js
import assert from 'node:assert/strict'
import { parse, stringify } from 'yaml'
import { pathToFileURL } from 'node:url'
import * as current from '../packages/engine/src/operation/index.js'
const path = process.argv[2]
assert.ok(path, 'Provide the v2 operation entry point from a separate checkout or build')
const old = await import(pathToFileURL(path).href)
assert.equal(old.collection.fromEntries, undefined, 'Expected a reader without fromEntries')
function value(r) {
  assert.ok(r.ok, JSON.stringify(r.error))
  return r.value
}
for (const [from, to] of [
  [old, current],
  [current, old],
]) {
  const { collection: c, compare, list, fields, field } = from
  const a = list(1, 0, 1, 2),
    b = list(1, 4)
  const ships = list(fields({ id: 'A', hp: 2 }), fields({ id: 'B', hp: 0 }))
  const expr =
    from === old
      ? [c.map(ships, fields({ health: field('hp') })), c.some(a, (x) => compare.above(x, 0)), c.sum(a)]
      : [
          c.project(ships, { health: field('hp') }),
          c.every(a, (x) => compare.above(x, 0)),
          c.partition(a, (x) => compare.above(x, 0)),
          c.chunk(a, 2),
          c.zip(a, b),
          c.union(a, b),
          c.intersection(a, b),
          c.difference(a, b),
        ]
  for (const node of expr) {
    const plan = value(from.compile(node))
    for (const doc of [JSON.parse(JSON.stringify(plan.document)), parse(stringify(plan.document))]) {
      const loaded = value(to.compile(doc))
      assert.deepEqual(value(to.execute(loaded, {})), value(from.execute(plan, {})))
    }
  }
  console.log(from === old ? 'v2 to v3' : 'v3 to v2', expr.length, 'declarations x JSON and YAML')
  if (from === current)
    for (const declaration of [
      c.keyBy(ships, field('id')),
      c.fromEntries(list(fields({ key: 'A', value: 2 }))),
    ]) {
      const saved = value(from.compile(declaration)).document
      const result = to.compile(JSON.parse(JSON.stringify(saved)))
      assert.ok(!result.ok)
      assert.equal(result.error.code, 'schema.invalid')
      console.log('v2 rejects new syntax:', result.error.code)
    }
}
