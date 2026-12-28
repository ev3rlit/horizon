import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import type { Result } from 'everlight-engine/result'
import { openModelProject, type ProjectEvaluation } from 'everlight-engine/modeling'
import { openRecipe, type WorldDocument, type WorldSource } from '../src/authoring.js'
import { generateTerrain, type Landscape } from '../src/terrain.js'
import { openDrive, type DriveInput } from '../src/runtime.js'

const file = (name: string) =>
  readFileSync(new URL('../../../examples/' + name, import.meta.url), 'utf8')
const root = file('procedural-world/red-mesa/red-mesa.world.json')
const tape = JSON.parse(file('procedural-world/red-mesa/drive-input.json')) as {
  steps: number
  commands: DriveInput[]
}
const talus = file('procedural-modeling/pickup/talus.model.json')
const expected = JSON.parse(
  readFileSync(
    new URL(
      '../../../docs/features/procedural-world/verification/contract-expected.json',
      import.meta.url,
    ),
    'utf8',
  ),
)
function value<T>(r: Result<T>) {
  if (!r.ok) assert.fail(JSON.stringify(r.error))
  return r.value
}

// Compare independent, freshly generated products, not just compiler/cache signatures.
// Preserve typed-array bytes and distinguish signed zeroes and field lengths.
function hash(...parts: unknown[]) {
  const h = createHash('sha256')
  function walk(v: unknown) {
    if (ArrayBuffer.isView(v)) {
      h.update(v.constructor.name + ':' + v.byteLength + ':')
      h.update(new Uint8Array(v.buffer, v.byteOffset, v.byteLength))
    } else if (typeof v === 'number') {
      h.update('n' + (Object.is(v, -0) ? '-0' : v) + ';')
    } else if (Array.isArray(v)) {
      h.update('[')
      for (const x of v) walk(x)
      h.update(']')
    } else if (v !== null && typeof v === 'object') {
      h.update('{')
      for (const k of Object.keys(v).sort()) {
        h.update(JSON.stringify(k))
        walk((v as Record<string, unknown>)[k])
      }
      h.update('}')
    } else h.update(JSON.stringify(v) ?? 'undefined')
  }
  walk(parts)
  return h.digest('hex')
}
function terrainSignature(t: Landscape) {
  const { raster, flow, area, deposit, water } = t.land
  return {
    relief: hash(raster.data, flow, area.data, deposit.data, water.data),
    main: hash(t.main.anchors, t.main.sections),
    access: hash(t.side.anchors, t.side.sections, t.junctionS),
    graded: hash(t.raster.data, t.culvert, t.detail(0, 920).data),
    placement: hash(t.sites, t.distribution.decisions, t.unresolved, t.buildings, t.obstacles),
  }
}
function modelSignature(source: WorldSource, previous?: ProjectEvaluation) {
  const node = source.recipe.nodes.find((n) => n.op === 'rig@1')!
  const plan = source.models[node.args.asset]
  const model = value(
    plan.evaluate({ ...plan.source.root.values, ...node.args.values }, false, previous),
  )
  const { artifact } = model
  return {
    model,
    geometry: hash(
      artifact.meshes.map((m) => [m.id, m.positions, m.normals, m.indices, m.uvs, m.tangents, m.colors]),
      artifact.instances.map((i) => [i.id, i.mesh.id, i.part, i.matrix, i.material, i.tint]),
    ),
  }
}
function driveSignature(doc: WorldDocument, t: Landscape) {
  const args = doc.recipe.nodes.find((n) => n.op === 'drive@1')!.args
  const rig = doc.recipe.nodes.find((n) => n.op === 'rig@1')!.args
  const drive = value(
    openDrive(t, {
      sM: args.spawn.sM,
      tM: args.spawn.tM,
      initialMps: args.initialMps,
      bedLength: rig.values.bedLength,
    }),
  )
  const contacts: number[] = []
  const h = createHash('sha256')
  try {
    for (const cmd of tape.commands) value(drive.submit(cmd))
    let steps = 0
    drive.subscribe(({ state }) => {
      steps++
      h.update(JSON.stringify(state))
      for (const [i, c] of state.contacts.entries()) {
        if (c.surface === 'gravel' && contacts[i] === undefined) contacts[i] = state.step
      }
    })
    for (let i = 0; i < tape.steps; i += 8) value(drive.tick(8))
    assert.equal(steps, tape.steps)
    assert.equal(drive.state().mode, 'drive')
    assert.deepEqual(drive.recording(), tape.commands)
    assert.ok(contacts[1] < contacts[3] && !contacts[0] && !contacts[2], JSON.stringify(contacts))
    assert.ok(drive.state().contacts.every((c) => c.surface === 'asphalt'))
    return { trace: h.digest('hex'), frontRight: contacts[1], rearRight: contacts[3] }
  } finally {
    drive.dispose()
  }
}
function cold(doc: WorldDocument) {
  return value(openRecipe(JSON.stringify(value(doc.pack()))))
}
const edits = [
  ['main', ['anchors', 5, 'offsetM'], 12],
  ['pickup', ['values', 'bedLength'], 2080],
  ['facades', ['overrides', 0, 'finish'], 'sand'],
  ['light', ['preset'], 'sunset'],
] as const

test('A, B, C and D create driveable worlds, incremental changes agree with cold terrain, model and tick outputs', () => {
  const a = value(openRecipe(root, talus))
  const initial = generateTerrain(a.recipe)
  const before = terrainSignature(initial)
  const base = modelSignature(a.source)
  const trace = driveSignature(a, initial)
  const summaries: Record<string, unknown> = { A: { ...before, ...trace, geometry: base.geometry } }
  assert.ok(Math.abs(initial.main.length - expected.route.base.lengthM) < 1e-6)
  assert.ok(initial.buildings.length > 0 && initial.sites.length > 0)
  for (const key of ['B', 'C', 'D']) {
    const recipe = JSON.parse(root)
    if (key !== 'C') recipe.seed = 941
    if (key !== 'B') recipe.nodes[2].args.anchors[11].xyz[0] = -60
    const d = value(openRecipe(JSON.stringify(recipe), talus))
    const t = generateTerrain(d.recipe)
    const stats = terrainSignature(t)
    assert.equal(stats.relief === before.relief, key === 'C')
    assert.equal(stats.main === before.main, key === 'B')
    assert.equal(t.culvert.down, t.land.outletIndex)
    assert.ok(
      Math.abs(t.main.length - (key === 'B' ? expected.route.base : expected.route.other).lengthM) <
        1e-6,
    )
    summaries[key] = { ...stats, ...driveSignature(d, t) }
    d.dispose()
  }
  for (const [node, path, v] of edits) {
    const candidate = value(a.stage(node, path, v))
    const edited = generateTerrain(candidate.recipe, initial)
    const incremental = modelSignature(candidate.source, base.model)
    value(a.publish(candidate, { stationary: true, supported: true }))
    const reopened = cold(a)
    const full = generateTerrain(reopened.recipe)
    const signature = terrainSignature(edited)
    const replay = driveSignature(a, edited)
    assert.deepEqual(signature, terrainSignature(full), node)
    assert.deepEqual(replay, driveSignature(reopened, full), node)
    assert.equal(incremental.geometry, modelSignature(reopened.source).geometry, node)
    assert.equal(initial.land, edited.land)
    assert.equal(signature.relief, before.relief)
    assert.equal(incremental.geometry === base.geometry, node !== 'pickup')
    if (node === 'main') {
      assert.notEqual(before.main, signature.main)
      assert.notEqual(before.graded, signature.graded)
      assert.notEqual(before.access, signature.access)
      assert.notEqual(before.placement, signature.placement)
      assert.ok(Math.abs(edited.main.length - initial.main.length - expected.route.deltaM) < 1e-6)
      const affected = edited.main.spans.flatMap((s, i) =>
        s === initial.main.spans[i] ? [] : [edited.main.anchors[i].id],
      )
      assert.deepEqual(affected, expected.route.affected)
    } else if (node === 'facades') {
      assert.notEqual(signature.placement, before.placement)
      assert.equal(signature.graded, before.graded)
      assert.equal(hash(edited.sites, edited.obstacles), hash(initial.sites, initial.obstacles))
    } else assert.deepEqual(signature, before)
    if (node === 'pickup') {
      const modelDoc = value(openModelProject(reopened.source.models.truck, { scope: reopened.scope }))
      try {
        value(modelDoc.edit({ bedLength: 2080 }))
        assert.deepEqual(modelDoc.read().model.dimensions.axles, incremental.model.dimensions.axles)
        assert.notEqual(replay.trace, trace.trace)
      } finally {
        modelDoc.dispose()
      }
    }
    if (node === 'light' || node === 'facades') assert.deepEqual(replay, trace)
    summaries[node] = { ...signature, ...replay, geometry: incremental.geometry }
    reopened.dispose()
    const undo = value(a.stageUndo())
    const restored = generateTerrain(undo.recipe, edited)
    value(a.publish(undo, { stationary: true, supported: true }))
    assert.deepEqual(terrainSignature(restored), before, node)
    assert.deepEqual(driveSignature(a, restored), trace, node)
    assert.equal(modelSignature(undo.source, incremental.model).geometry, base.geometry)
    assert.equal(a.text(), root)
  }
  console.log('Red Mesa CPU products', JSON.stringify(summaries))
  a.dispose()
})
