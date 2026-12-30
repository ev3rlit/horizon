// 02 design witness. This file uses current imports only, with in-memory documents.
// The wire from the model to the growth function is deliberately external to the application.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { z } from 'zod'
import * as animation from 'everlight-engine/animation'
import * as operation from 'everlight-engine/operation'
import * as authoring from 'everlight-engine/authoring'
import * as modeling from 'everlight-engine/modeling'
import { modelWorld } from '@everlight/rendering/host'
import { createLiveModel } from '../../../packages/editor/src/live/documents.ts'
import { castella, castellaModel } from '../../../examples/procedural-modeling/castella/design.ts'
import { bindPortrait } from '../../../examples/procedural-modeling/castella/coat.ts'
import { groom } from '../../../examples/procedural-modeling/castella/groom.ts'
import { growPose, moment } from '../../../examples/procedural-modeling/castella/growth.ts'
import { animateCastella } from '../../../examples/procedural-modeling/castella/walk.ts'
import { bindThroat } from '../../../examples/procedural-modeling/castella/throat.ts'

function get(r) {
  assert.ok(r.ok, JSON.stringify(r.error))
  return r.value
}
const widthPct = { type: 'number', label: 'Width (%)', min: 1, max: 150, step: 1, default: 76 }
const { root } = castellaModel
const open = modeling.modelAssemblySource(
  {
    ...castellaModel,
    root: {
      ...root,
      inputs: { ...root.inputs, widthPct },
      values: { ...root.values, widthPct: widthPct.default },
    },
  },
  castella.flatMap((s) => s.items),
)
const schemas = { age: z.number().min(0).max(1), widthPct: z.int().min(1).max(150) }
const refs = operation.inputs(schemas)
const width = (pct, age) =>
  operation.math.interpolate(
    1,
    operation.math.divide(pct, 100),
    operation.math.smoothstep(0.08, 0.95, age),
  )
const doc = (expr) => get(operation.compile(expr, { inputs: schemas })).document
const formula = doc(width(refs.widthPct, refs.age))
assert.deepEqual(doc(operation.pipe(refs.age, operation.partial(width, refs.widthPct))), formula)
assert.deepEqual(doc(operation.curry(width)(refs.widthPct)(refs.age)), formula)

const clock = 'growth'
const age = { source: 'age', unit: 'normalized', clock }
const pct = { source: 'widthPct', contract: 'percent@1', clock }
const node = animation.animationCall(
  'probe.width@1',
  {
    id: 'width',
    pct: { input: 'widthPct' },
    age: { input: 'age' },
    formula,
  },
  'ratio',
)
const saved = JSON.stringify({
  kind: 'animation.source',
  version: 1,
  id: 'sample',
  library: 'probe@1',
  inputs: { age, widthPct: pct },
  ...animation.animationRecipe({ width: node }),
})
function reopen(text) {
  const source = JSON.parse(text)
  const field = get(operation.compile(source.program.compose[0].options.formula, { inputs: schemas }))
  const ref = animation.animationRefSchema
  const input = (declaration, port, schema) => ({
    declaration,
    port,
    validate: (x) => schema.safeParse(x).success,
  })
  const inputs = {
    widthPct: input(pct, { kind: 'control', contract: pct.contract, clock }, schemas.widthPct),
    age: input(age, { kind: 'scalar', unit: age.unit, clock }, schemas.age),
  }
  const read = animation.animationOperation(
    z.strictObject({ id: z.string(), pct: ref, age: ref, formula: z.json() }),
    {
      revision: '1',
      sockets: (o) => ({
        age: { ref: o.age, path: ['age'], expect: inputs.age.port },
        widthPct: { ref: o.pct, path: ['pct'], expect: inputs.widthPct.port },
      }),
      outputs: () => ({ ratio: { kind: 'scalar', unit: 'ratio', clock } }),
      evaluate: (_, values) => ({ ratio: get(operation.execute(field, { inputs: values })) }),
    },
  )
  const graph = get(
    animation.compileAnimationSource(source, {
      library: source.library,
      inputs,
      operations: { 'probe.width@1': read },
    }),
  )
  return get(graph.bind({}))
}
const bound = reopen(saved)
const invalid = bound.evaluate({ widthPct: 0.76, age: 1 })
assert.ok(!invalid.ok)
assert.deepEqual(invalid.error.path, ['inputs', 'widthPct'])
const source = get(authoring.readModelProjectSync(open))
const model = get(get(modeling.compileModelProject(source)).evaluate(source.root.values, false))
const skin = groom(modelWorld(model.artifact), model.dimensions.neckLength)
const rest = { ...skin, meshes: skin.meshes.map(bindPortrait) }
const walk = animateCastella(rest, model)
const finish = bindThroat(rest, model)
const at = [5.6, 11.9].map((t) => {
  const { body, travel, glance } = moment(t)
  return { t, body, travel, glance, pose: walk(t, travel) }
})

// P0 observations, never requirements to reproduce defects in the new path.
// Count local mesh attributes per instance, before any camera or GPU processing.
function directions(world) {
  let offAxis = 0
  let nonUnit = 0
  for (const { mesh, id } of world.instances) {
    if (id === 'floor') continue
    const { normals: n, tangents: t } = world.meshes.find((m) => m.id === mesh)
    for (let i = 0, j = 0; i < n.length; i += 3, j += 4) {
      if (Math.abs(Math.hypot(n[i], n[i + 1], n[i + 2]) - 1) > 1e-5) nonUnit++
      if (t && Math.abs(n[i] * t[j] + n[i + 1] * t[j + 1] + n[i + 2] * t[j + 2]) > 1e-5) offAxis++
    }
  }
  const { positions, indices } = world.meshes.find((m) => m.id === 'eyes_glint')
  const coincident = []
  for (let i = 0; i < indices.length; i += 3) {
    const xyz = [0, 1, 2].map((j) => {
      const k = indices[i + j] * 3
      return positions.subarray(k, k + 3).join(',')
    })
    if (new Set(xyz).size < 3) coincident.push(i / 3)
  }
  return { offAxis, nonUnit, coincident }
}
console.log('rest', directions(rest))
for (const { t, body, pose, travel, glance } of at) {
  const grown = growPose(pose, body, 565, glance, travel, rest)
  console.log('local frames', t, { walk: directions(pose), grown: directions(grown) })
}
function observe(owner, graph) {
  const widthPct = owner.observe().values.widthPct
  return at.map(({ body, pose, travel, glance }) => {
    const { values, executed } = get(graph.evaluate({ widthPct, age: body.age }, ['width', 'width']))
    assert.deepEqual(executed, ['width'])
    const neckWidth = values.width
    if (widthPct === 76) assert.ok(Math.abs(body.neckWidth - neckWidth) < 1e-12)
    if (widthPct === 100) assert.equal(neckWidth, 1)
    const world = finish(growPose(pose, { ...body, neckWidth }, 565, glance, travel, rest))
    const positions = (id) => world.meshes.find((m) => m.id === id).positions
    return {
      neckWidth,
      throat: positions('throat_coat'),
      head: positions('head_honey'),
      hoof: positions('forelegs_hoof'),
    }
  })
}
const owner = createLiveModel({ id: root.id, open })
const apply = (change) => owner.apply({ baseRevision: owner.observe().revision, ...change })
try {
  const original = observe(owner, bound)
  await assert.rejects(apply({ values: { widthPct: 0 } }), /schema.invalid/)
  assert.equal(owner.observe().revision, 0)
  const report = await apply({ values: { widthPct: 100 } })
  assert.equal(report.rebuilt, 0)
  const wide = observe(owner, bound)
  for (const [i, frame] of wide.entries()) {
    assert.notDeepEqual(frame.throat, original[i].throat)
    assert.deepEqual(frame.head, original[i].head)
    assert.deepEqual(frame.hoof, original[i].hoof)
  }
  await apply({ history: 'undo' })
  assert.deepEqual(observe(owner, bound), original)
  await apply({ history: 'redo' })
  assert.deepEqual(observe(owner, bound), wide)
  assert.equal(owner.observe().revision, 3)
  const reopened = createLiveModel({
    id: root.id,
    open: get(authoring.readModelProjectSync({ packageText: owner.source() })),
  })
  try {
    assert.deepEqual(observe(reopened, reopen(saved)), wide)
    assert.equal(reopened.observe().revision, 0)
  } finally {
    reopened.close()
  }
  console.log(
    'width',
    original.map((f) => f.neckWidth),
    wide.map((f) => f.neckWidth),
    'undo/redo/relink OK',
  )
} finally {
  owner.close()
}

// A miter at the middle station makes the actual maximum exceed the nominal radius.
const path = Array.from({ length: 9 }, (_, i) => [i / 4, 0.35 * Math.sin((Math.PI * i) / 8), 0])
const tube = get(operation.execute(get(operation.compile(operation.geometry.tube(path, 0.05, 8))), {}))
const radii = tube.positions.map(([x, y, z]) => Math.hypot(x - 1, y - 0.35, z)).filter((d) => d < 0.06)
assert.equal(radii.length, 8)
assert.ok(Math.abs(Math.min(...radii) - 0.05) < 1e-8)
assert.ok(Math.abs(Math.max(...radii) - 0.050283128) < 1e-8)
console.log('middle section at 90% in mm', Math.min(...radii) * 900, Math.max(...radii) * 900)

// The proposed graph is checked as data only. Its new surface operation is not installed.
const graph = animation.animationSourceSchema.parse(
  JSON.parse(readFileSync(new URL('./span.source.json', import.meta.url), 'utf8')),
)
const vector = z.tuple([z.number(), z.number(), z.number()])
const weight = z.number().min(0).max(1)
const slots = {
  points: z.array(z.strictObject({ carry: weight, wall: weight, radial: vector })),
  travel: vector,
  width: z.number().positive(),
}
const field = get(operation.compile(graph.program.compose[0].options.field, { inputs: slots }))
const sourceField = operation.inputs(slots)
const asField = operation.collection.map(sourceField.points, (p) =>
  operation.vector.add(
    operation.vector.scale(sourceField.travel, operation.lookup(p, 'carry')),
    operation.vector.scale(
      operation.lookup(p, 'radial'),
      operation.math.multiply(
        operation.lookup(p, 'wall'),
        operation.math.subtract(sourceField.width, 1),
      ),
    ),
  ),
)
assert.deepEqual(get(operation.compile(asField, { inputs: slots })).document, field.document)
assert.deepEqual(graph.program.compose[0].options.field, field.document)
const radial = [0, 0.05, 0]
const points = [
  { carry: 0, wall: 0, radial },
  { carry: 0.5, wall: 1, radial },
  { carry: 1, wall: 0, radial },
]
const deltas = get(operation.execute(field, { inputs: { points, travel: [0.4, 0, 0], width: 0.9 } }))
assert.deepEqual(deltas[0].map(Math.abs), [0, 0, 0])
assert.ok(Math.abs(deltas[1][1] + 0.005) < 1e-12)
assert.deepEqual([deltas[1][0], deltas[2][0], Math.abs(deltas[2][1])], [0.2, 0.4, 0])
console.log('envelope and embedded Operation OK', Buffer.byteLength(JSON.stringify(field.document)))

// Independent rational coefficients, including all four transition stations.
// This tests the serialized field, not the proposed site preparation API.
const translation = [0, 0, 2 / 27, 7 / 27, 1 / 2, 20 / 27, 25 / 27, 1, 1]
const contraction = [0, 0, 7 / 27, 20 / 27, 1, 20 / 27, 7 / 27, 0, 0]
const smooth = (x) => {
  const t = Math.min(1, Math.max(0, x))
  return t * t * (3 - 2 * t)
}
let checked = 0
let peak = 0
for (const axis of [0, 2]) {
  const centers = path.map(([x, y]) => (axis === 0 ? [x, y, 0] : [0, y, x]))
  const travel = axis === 0 ? [0.4, 0, 0] : [0, 0, 0.4]
  for (const segments of [8, 16]) {
    const mesh = get(
      operation.execute(get(operation.compile(operation.geometry.tube(centers, 0.05, segments))), {}),
    )
    const ids = mesh.positions.map((p) => {
      const matches = centers.flatMap((c, k) =>
        Math.hypot(...c.map((x, i) => x - p[i])) < 0.06 ? [k] : [],
      )
      assert.equal(matches.length, 1)
      return matches[0]
    })
    for (let k = 0; k < 9; k++) assert.equal(ids.filter((id) => id === k).length, segments)
    const rows = mesh.positions.map((p, i) => ({
      carry: smooth((ids[i] - 1) / 6),
      wall: smooth(1 - Math.abs(ids[i] - 4) / 3),
      radial: p.map((x, j) => x - centers[ids[i]][j]),
    }))
    const offsets = get(operation.execute(field, { inputs: { points: rows, travel, width: 0.9 } }))
    mesh.positions.forEach((p, i) => {
      const k = ids[i]
      const diff = p.map((x, j) => {
        const c = centers[k][j]
        const expected = c + translation[k] * travel[j] + (x - c) * (1 - contraction[k] / 10)
        return x + offsets[i][j] - expected
      })
      peak = Math.max(peak, Math.hypot(...diff))
      checked++
    })
  }
}
assert.equal(checked, 432)
assert.ok(peak < 1e-12)
console.log('hose points', checked, 'max distance in metres', peak)

// Test only signal transport. Freezing a buffer does not make its bytes read-only.
const signal = { source: 'payload', contract: 'probe.samples@1', clock }
const port = { kind: 'payload', contract: signal.contract, clock }
const read = animation.animationOperation(
  z.strictObject({ id: z.string(), data: animation.animationRefSchema }),
  {
    revision: '1',
    sockets: (o) => ({ data: { ref: o.data, path: ['data'], expect: port } }),
    outputs: () => ({ first: { kind: 'scalar' } }),
    evaluate: (_, { data }) => ({
      first: data instanceof ArrayBuffer ? new Float32Array(data)[0] : data[0],
    }),
  },
)
const payload = get(
  get(
    animation.compileAnimationSource(
      {
        kind: 'animation.source',
        version: 1,
        id: 'carrier',
        library: 'probe@1',
        inputs: { data: signal },
        ...animation.animationRecipe({
          value: animation.animationCall(
            'probe.first@1',
            { id: 'start', data: { input: 'data' } },
            'first',
          ),
        }),
      },
      {
        library: 'probe@1',
        inputs: { data: { declaration: signal, port } },
        operations: { 'probe.first@1': read },
      },
    ),
  ).bind({}),
)
const array = new Float32Array([42])
const raw = payload.evaluate({ data: array })
assert.equal(raw.ok, false)
assert.equal(get(payload.evaluate({ data: array.buffer })).values.value, 42)
assert.equal(get(payload.evaluate({ data: [42] })).values.value, 42)
console.log('typed view refused', raw.error.code, 'plain values / copied ArrayBuffer OK')
