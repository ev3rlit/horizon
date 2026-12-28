// 01 Ultra scope witness for main 6493ad43. No devices, user files or writes.
// Run from the repository root with Node 24 and --import tsx.
import assert from 'node:assert/strict'
import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'
import {
  assemble,
  section,
  single,
} from '../../../../../examples/procedural-modeling/pickup/assembly.ts'
import { parse, serialize } from '../../../../../examples/procedural-modeling/pickup/edits.ts'
import { library } from '../../../../../examples/procedural-modeling/pickup/source.ts'
import {
  defaults,
  edit,
  keys,
  layout,
  presets,
  read,
} from '../../../../../examples/procedural-modeling/pickup/parameters.ts'
import { sections, truck } from '../../../../../examples/procedural-modeling/pickup/truck.ts'
import {
  describeTyre,
  tyreInputs,
  tyrePlan,
} from '../../../../../examples/procedural-modeling/pickup/tyre-operation.ts'
import {
  openModelSource,
  materializeModel,
  workshopV4,
} from '../../../../../packages/engine/src/modeling/index.ts'
import {
  collection,
  compile,
  execute,
  fields,
  geometry,
  inputs,
  list,
  lookup,
  math,
  vector,
} from '../../../../../packages/engine/src/operation/index.ts'
import { sheetMesh } from '../../../../../packages/rendering/src/host/index.ts'

// A stored pickup call and its trusted definition produce only the load floor.
const text = serialize(defaults)
const source = JSON.parse(text)
const rejected = openModelSource(source)
assert.ok(!rejected.ok)
assert.equal(rejected.error.code, 'model.library')
const opened = read(openModelSource(source, library))
assert.deepEqual(
  opened.parts.map((p) => p.id),
  ['deck'],
)
const deck = read(materializeModel(opened.parts, 0))
console.log('saved', {
  bytes: Buffer.byteLength(text),
  controls: keys.length,
  workshop: rejected.error.code,
  talusOutputs: opened.parts.map((p) => p.id),
})

// A successful counterexample to "nothing is portable". No TALUS recipe is
// installed for this four-site stand-in, only the engine's existing workshop.
const rowsSchema = {
  sites: z.array(z.object({ name: z.string(), x: z.number(), y: z.number(), z: z.number() })),
}
const sites = collection.map(inputs(rowsSchema).sites, (row) =>
  fields({
    site: list(lookup(row, 'name')),
    position: vector.scale(vector.vec3(lookup(row, 'x'), lookup(row, 'y'), lookup(row, 'z')), 0.001),
  }),
)
const operation = read(compile(sites, { inputs: rowsSchema })).document
const wheels = sections.find((s) => s.id === 'wheel')!
const bindings = {
  sites: wheels.sites.place(layout(defaults)).map(({ id: name, at: [x, y, z] }) => ({ name, x, y, z })),
}
const fixture = {
  ...source,
  library: workshopV4.name,
  id: 'sites',
  program: {
    version: 1,
    compose: [
      { use: 'shape.box@1', options: { id: 'blank', width: 0.1, height: 0.1, depth: 0.1 } },
      { use: 'part.instances@1', options: { id: 'copies', input: 'blank', operation, bindings } },
    ],
  },
  outputs: ['copies'],
}
const copies = read(openModelSource(JSON.parse(JSON.stringify(fixture)), workshopV4))
const placed = read(materializeModel(copies.parts, 0))
assert.equal(placed.meshes.length, 1)
assert.equal(placed.instances.length, 4)
for (const [i, { x, y, z }] of bindings.sites.entries())
  assert.deepEqual(placed.instances[i].matrix.slice(9), [x * 0.001, y * 0.001, z * 0.001])
console.log('stored box placements', placed.meshes.length, placed.instances.length)

// The operation document survives serialization but its input validators live outside it.
const savedPlan = JSON.stringify(tyrePlan.document)
const unbound = compile(JSON.parse(savedPlan))
assert.ok(!unbound.ok)
assert.equal(unbound.error.code, 'operation.input')
const { radius, tread, rimRadius } = layout(defaults)
const dimensions = { radius, tread, rimRadius }
const plan = read(compile(JSON.parse(savedPlan), { inputs: tyreInputs }))
const tyre = read(execute(plan, { inputs: { dimensions } }))
assert.deepEqual(tyre, describeTyre(dimensions))
console.log('tyre', { bytes: Buffer.byteLength(savedPlan), withoutSchema: unbound.error.code })

// Keep edits in a different session from the reference. Compare data and
// selection addresses, then check that the same mesh objects remain shared.
for (const { name, values } of presets) {
  const restored = parse(serialize(values))
  const original = truck(values),
    replay = truck(restored)
  try {
    for (const preview of [false, true]) {
      const before = original.evaluate(values, preview)
      const after = replay.evaluate(restored, preview)
      assert.deepEqual(after.artifact, before.artifact)
      assert.deepEqual(after.parts, before.parts)
      const { meshes, instances } = before.artifact
      const sites = instances.map((i) => meshes.indexOf(i.mesh))
      assert.deepEqual(
        after.artifact.instances.map((i) => after.artifact.meshes.indexOf(i.mesh)),
        sites,
      )
      const triangles = (ms: typeof meshes) => ms.reduce((s, m) => s + m.indices.length / 3, 0)
      const summary = {
        name,
        preview,
        meshes: meshes.length,
        instances: instances.length,
        uniqueTriangles: triangles(meshes),
        placedTriangles: triangles(instances.map((i) => i.mesh)),
        finishes: new Set(instances.map((i) => i.material)).size,
      }
      console.log(JSON.stringify(summary))
      if (values === defaults && !preview) {
        assert.equal(sections.length, 25)
        assert.equal(meshes.length, 107)
        assert.equal(instances.length, 198)
        assert.deepEqual(instances[0].mesh.positions, deck.instances[0].mesh.positions)
        for (const section of sections) {
          const parts = instances.filter((i) => before.parts.get(i.id)?.id === section.id)
          console.log(
            section.id,
            new Set(parts.map((i) => i.mesh)).size,
            parts.length,
            section.uses.join(','),
          )
        }
      }
    }
  } finally {
    original.dispose()
    replay.dispose()
  }
}
const session = truck()
try {
  for (const [key, value] of [
    ['bedLength', 2080],
    ['rim', 22],
    ['tread', 315],
    ['crown', 60],
  ] as const) {
    const before = session.evaluate(defaults)
    const after = session.evaluate(edit(defaults, key, value))
    const prev = new Map(before.artifact.instances.map((i) => [i.id, i]))
    const same = after.artifact.instances.filter((i) => i.mesh === prev.get(i.id)?.mesh)
    const moved = same.filter((i) => i.matrix.some((n, j) => n !== prev.get(i.id)!.matrix[j]))
    console.log(key, value, after.rebuilt.join(','), { shared: same.length, moved: moved.length })
    if (key === 'bedLength') {
      const rear = moved.find((i) => i.id === 'wheel_rubberRearR')!
      assert.ok(Math.abs(rear.matrix[11] - prev.get(rear.id)!.matrix[11] - 0.5) < 1e-12)
      assert.ok(!moved.some((i) => i.id === 'wheel_rubberFrontR'))
    }
  }
} finally {
  session.dispose()
}

// A synthetic failure after the real frame has been built. Inspect both the
// document revision and the mesh data when going back to the original inputs.
const frame = sections.find((s) => s.id === 'frame')!
const stop = section('stop', 'probe', ['bedLength'], single, (_press, d) => {
  if (d.bedLength !== defaults.bedLength) throw Error('probe.stop')
})
const interrupted = assemble([frame, stop])
try {
  const before = interrupted.evaluate(defaults)
  assert.throws(() => interrupted.evaluate(edit(defaults, 'bedLength', 2080)), /probe\.stop/)
  const atFailure = interrupted.doc.read().model.plan.revision
  const restored = interrupted.evaluate(defaults)
  const original = new Map(before.artifact.meshes.map((m) => [m.id, m.positions]))
  const changed = restored.artifact.meshes
    .filter((m) => !isDeepStrictEqual(m.positions, original.get(m.id)))
    .map((m) => m.id)
  console.log('late failure', {
    revisions: [before.artifact.revision, atFailure, restored.artifact.revision],
    changedAfterReset: changed,
  })
} finally {
  interrupted.dispose()
}

// Same 3x3 control points, different conventions for a one-cell border and
// the front face. Compare the corner at [0,0,0] before any material is bound.
const sheet = sheetMesh('patch', { columns: 2, rows: 2, at: (u, v) => [u, v, u * u] })
const samples = collection.map(collection.range(0, 3), (j) =>
  collection.map(collection.range(0, 3), (i) => {
    const u = math.divide(i, 2)
    return vector.vec3(u, math.divide(j, 2), math.multiply(u, u))
  }),
)
const patch = read(execute(read(compile(geometry.sheet(samples))), {}))
const a = Array.from(sheet.normals.slice(0, 3)),
  b = patch.normals![0]
assert.deepEqual(Array.from(sheet.positions.slice(0, 3)), [0, 0, 0])
assert.deepEqual(patch.positions[patch.corners[0]], [0, 0, 0])
const dot = a.reduce((s, n, i) => s + n * b[i], 0)
assert.ok(dot < -0.89 && dot > -0.9)
console.log('corner normals', { a, b, dot })
