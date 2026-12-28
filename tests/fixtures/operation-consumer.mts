import assert from 'node:assert/strict'
import { z } from 'zod'
import { rows } from 'everlight-engine/composition'
import {
  collection as c,
  compare,
  compile,
  curve,
  execute,
  field,
  fields,
  geometry,
  inputs,
  list,
  math,
  modifier,
  surface,
  transform,
  vector,
  type Operation,
} from 'everlight-engine/operation'

const schemas = { fleet: z.array(z.object({ id: z.string(), hp: z.number() })) }
const { fleet } = inputs(schemas)
const id = field<string>('id')
const hp = field<number>('hp')
const alive = compare.above(hp, 0)
const cards: Operation<{ ship: string; health: number }[]> = c.project(fleet, { ship: id, health: hp })
const ids = c.map(fleet, id)
const allowed = list('B', 'C')
const report = fields({
  cards,
  all: c.every(fleet, alive),
  any: c.some(fleet, alive),
  duty: c.partition(fleet, alive),
  waves: c.chunk(ids, 2),
  docks: c.zip(ids, list(1, 2)),
  ships: c.keyBy(fleet, id),
  health: c.fromEntries(c.project(fleet, { key: id, value: hp })),
  dispatched: c.intersection(ids, allowed),
  waiting: c.difference(ids, allowed),
  known: c.union(ids, allowed),
})
const original = compile(report, { inputs: schemas })
assert.ok(original.ok)
const saved = JSON.stringify(original.value.document)
assert.doesNotMatch(saved, /diagnostics|sequences|statistics/)
const first = { id: 'A', hp: 0 },
  second = { id: 'B', hp: 3 },
  last = { id: 'A', hp: 7 }
const binding = { inputs: { fleet: [first, second, last] } }
const expected = {
  cards: [
    { ship: 'A', health: 0 },
    { ship: 'B', health: 3 },
    { ship: 'A', health: 7 },
  ],
  all: false,
  any: true,
  duty: { passed: [second, last], failed: [first] },
  waves: [['A', 'B'], ['A']],
  docks: [
    ['A', 1],
    ['B', 2],
  ],
  ships: { A: last, B: second },
  health: { A: 7, B: 3 },
  dispatched: ['B'],
  waiting: ['A', 'A'],
  known: ['A', 'B', 'C'],
}

const edited = JSON.parse(saved)
for (const read of [original.value.document, edited]) {
  const restored = compile(read, { inputs: schemas })
  assert.ok(restored.ok)
  const result = execute(restored.value, binding)
  assert.ok(result.ok)
  assert.deepEqual(result.value, expected)
}
edited.value.fields.ready = edited.value.fields.any
delete edited.value.fields.any
const changed = compile(edited, { inputs: schemas })
assert.ok(changed.ok)
const result = execute(changed.value, binding)
assert.ok(result.ok)
const { any, ...rest } = expected
assert.deepEqual(result.value, { ...rest, ready: any })
assert.equal(JSON.stringify(original.value.document), saved)
console.log('Verified installed collection declarations, edits and execution')

// Exercise the installed incremental path after a document round-trip.
const living = c.filter(fleet, alive)
const status = compile(
  fields({ n: c.count(living), total: c.sum(living, hp), max: c.max(living, hp) }),
  { inputs: schemas },
)
assert.ok(status.ok)
const document = JSON.stringify(status.value.document)
assert.doesNotMatch(document, /opening|omitMembers|fixedKeys|directRow|shareInitial|skipInitialFields/)
const restored = compile(JSON.parse(document), { inputs: schemas })
assert.ok(restored.ok)
const table = rows.track([last, second])
const opened = restored.value.open({ inputs: { fleet: table } })
assert.ok(opened.ok)
const live = opened.value
assert.equal(live.mode.kind, 'incremental')
assert.equal(live.statistics().scanned, 2)
table.commit([{ id: 'A', patch: { hp: 0 } }])
const afterSinking = { n: 1, total: 3, max: 3 }
assert.deepEqual(live.read(), afterSinking)
assert.equal(live.statistics().scanned, 3)
const events: unknown[] = []
live.subscribe((now, previous) => events.push([previous, now]))
table.commit([{ remove: 'B' }])
assert.deepEqual(events, [[afterSinking, { n: 0, total: 0, max: null }]])
assert.equal(live.statistics().scanned, 3)
live.dispose()
table.commit([{ insert: second }])
assert.equal(events.length, 1)
table.dispose()
console.log('Verified installed incremental opening, updates and release')

// Headless consumers get the same typed operations without a renderer.
const profile = curve.line([1, 0, 0], [1, 2, 0])
const shell = surface.revolve(profile, [0, 0, 0], [0, 1, 0])
const panel = modifier.subdivide(surface.tessellate(shell, 2, 16))
const offset = vector.vec3(math.sin(Math.PI / 2), 0, 0)
const model = compile(
  fields({
    part: geometry.instance(panel, transform.translate(offset)),
    volume: geometry.volume(geometry.box([2, 3, 4])),
  }),
)
assert.ok(model.ok)
const evaluated = execute(model.value, {})
assert.ok(evaluated.ok)
assert.equal(evaluated.value.volume, 24)
const artifact = geometry.materialize(evaluated.value.part)
assert.ok(artifact.ok)
assert.equal(artifact.value.instances[0].matrix[9], 1)
assert.equal(artifact.value.meshes[0].indices.length, 2 * 16 * 2 * 4 * 3)
console.log('Verified installed curve, surface, modifier, placement and volume operations')
