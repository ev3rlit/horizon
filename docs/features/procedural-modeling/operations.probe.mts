// Run from the repository root with node --import tsx.
import assert from 'node:assert/strict'
import { z } from 'zod'
import { rows } from '../../../packages/engine/src/composition/index.js'
import {
  box,
  compileModel,
  compileModelResult,
  instancesFrom,
  model,
} from '../../../packages/engine/src/modeling/index.js'
import {
  collection,
  compare,
  compile,
  execute,
  field,
  fields,
  inputs,
  list,
  logic,
  math,
  pipe,
} from '../../../packages/engine/src/operation/index.js'
import { bindWorldOperation, type WorldCommit } from '../../../packages/engine/src/worlds/index.js'
import { problem, value } from '../../../tests/support/operation.js'

// Produce a model3d document as ordinary data, then validate it in the modeling domain.
const sizes = { length: z.number().positive() }
const { length } = inputs(sizes)
const base = model(box([10, 4, 6]))
const unresolved = { ...base, parts: [{ kind: 'box', size: [length, 4, 6] }] }
const rejected = problem(compileModelResult(unresolved))
const hull = fields({
  kind: 'model3d',
  version: 1,
  unit: 'm',
  angle: 'rad',
  parts: list(fields({ kind: 'box', size: list(length, 4, 6) })),
})
const saved = JSON.stringify(value(compile(hull, { inputs: sizes })).document)
const restored = value(compile(JSON.parse(saved), { inputs: sizes }))
function build(n: number) {
  return compileModel(value(execute(restored, { inputs: { length: n } })))
}
const a = build(10)
const b = build(18)
assert.deepEqual(a.ir, base)
assert.deepEqual(b.ir, model(box([18, 4, 6])))
console.log('model3d', rejected.code, a.shapes, b.shapes)

// The host supplies these sample rows. No API extracts editable faces here.
const faces = [
  { id: 'top', role: 'armor', ny: 1, x: 0, y: 2, z: 0 },
  { id: 'bottom', role: 'armor', ny: -1, x: 0, y: -2, z: 0 },
  { id: 'right', role: 'armor', ny: 0, x: 5, y: 0, z: 0 },
  { id: 'left', role: 'armor', ny: 0, x: -5, y: 0, z: 0 },
  { id: 'front', role: 'armor', ny: 0, x: 0, y: 0, z: 3 },
  { id: 'back', role: 'armor', ny: 0, x: 0, y: 0, z: -3 },
]
const schema = {
  faces: z.array(
    z.object({
      id: z.string(),
      role: z.string(),
      ny: z.number(),
      x: z.number(),
      y: z.number(),
      z: z.number(),
    }),
  ),
}
const top = pipe(inputs(schema).faces, (source) =>
  collection.filter(
    source,
    logic.and(compare.equals(field('role'), 'armor'), compare.above(field('ny'), 0.99)),
  ),
)
const sites = collection.map(
  top,
  fields({
    id: field<string>('id'),
    position: list(field<number>('x'), math.add(field<number>('y'), 0.1), field<number>('z')),
  }),
)
const count = value(compile(collection.count(top), { inputs: schema }))
const placement = value(compile(sites, { inputs: schema }))
const table = rows.track(faces)
const live = { inputs: { faces: table } }
const total = value(count.open(live))
const preview = value(placement.open(live))
const frozen = value(placement.open({ inputs: { faces } }))
const panel = compileModel(model(box([8, 0.2, 4])))
const placed = instancesFrom(panel, preview.read())
assert.equal(placed.shapes, panel.shapes)
assert.equal(placed.instances[0].site, 'top')
assert.deepEqual(placed.instances[0].matrix.slice(9), [0, 2.1, 0])
assert.equal(total.read(), 1)
console.log('before', total.mode, total.statistics(), preview.mode, preview.statistics())
table.commit([{ id: 'top', patch: { role: 'window' } }])
assert.deepEqual([total.read(), preview.read(), frozen.read().length], [0, [], 1])
assert.equal(total.mode.kind, 'incremental')
assert.equal(preview.mode.kind, 'full')
console.log('after', total.statistics(), preview.statistics(), 'snapshot', frozen.read())
total.dispose()
preview.dispose()
frozen.dispose()
table.dispose()

// Compare mixed input lifetimes with an explicit snapshot of each commit.
const mixed = { ...schema, ...sizes }
const slots = inputs(mixed)
const width = value(compile(math.divide(slots.length, collection.count(slots.faces)), { inputs: mixed }))
const source = rows.track(faces)
const scope = { id: 'preview', generation: 1 }
type Edit = WorldCommit<{ length: number; faceRevision: number }>
const commit = (tick: number, length: number): Edit => ({
  scope,
  tick,
  at: tick,
  state: { length, faceRevision: source.revision },
  outputs: [],
  stopped: false,
})
const bind = (track: boolean, revision?: (edit: Edit) => number) =>
  bindWorldOperation(
    scope,
    width,
    (current: () => Edit) => ({
      inputs: { faces: track ? source : faces, length: () => current().state.length },
    }),
    revision,
  )
const correct = (edit: Edit) => edit.state.faceRevision
for (const [mode, session] of [
  ['snapshot + getter', bind(false)],
  ['snapshot + getter + revision', bind(false, correct)],
  ['tracked + getter + revision', bind(true, correct)],
] as const) {
  const widths = [value(session.read(commit(1, 12))), value(session.read(commit(2, 18)))]
  if (mode.startsWith('snapshot')) assert.deepEqual(widths, [2, 3])
  // A stale value is a counterexample, never the expected model behavior.
  if (widths[1] !== 3) console.warn('STALE: expected 18 / 6 = 3, observed', widths[1])
  console.log(mode, widths, session.inspect())
  session.dispose()
}
for (const revision of [undefined, (edit: Edit) => edit.state.faceRevision + 1]) {
  const session = bind(true, revision)
  const { code } = problem(session.read(commit(1, 12)))
  assert.equal(code, 'world.revision')
  console.log(revision ? 'wrong revision' : 'no revision', code)
  session.dispose()
}
let currentLength = 12
const direct = value(width.open({ inputs: { faces: source, length: () => currentLength } }))
const before = direct.read()
currentLength = 18
const directResult = [before, direct.read(), value(direct.refresh())]
assert.deepEqual(directResult, [2, 2, 3])
console.log('direct session: read, read, refresh', directResult)
direct.dispose()
const both = bind(true, correct)
const first = value(both.read(commit(1, 12)))
const initialRevision = source.revision
source.commit([{ id: 'top', patch: { role: 'window' } }])
const second = value(both.read(commit(2, 18)))
console.log('new row revision', [initialRevision, source.revision], [first, second], both.inspect())
if (second !== 3) console.warn('STALE: expected 18 / 6 = 3, observed', second)
both.dispose()
source.dispose()
