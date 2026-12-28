import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import type { Result } from 'everlight-engine/result'
import type { ProjectEvaluation } from 'everlight-engine/modeling'
import type { WorldDocument, WorldSource } from '@everlight/procedural-world'
import type { Landscape } from '@everlight/procedural-world/terrain'
import { openDrive, type DriveInput } from '@everlight/procedural-world/runtime'

export type Tape = { steps: number; commands: DriveInput[] }
export function value<T>(r: Result<T>) {
  if (!r.ok) assert.fail(JSON.stringify(r.error))
  return r.value
}

// Compare independent, freshly generated products, not just compiler/cache signatures.
// Preserve typed-array bytes and distinguish signed zeroes and field lengths.
export function hash(...parts: unknown[]) {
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
export function terrainSignature(t: Landscape) {
  const { raster, flow, area, deposit, water } = t.land
  return {
    relief: hash(raster.data, flow, area.data, deposit.data, water.data),
    main: hash(t.main.anchors, t.main.sections),
    access: hash(t.side.anchors, t.side.sections, t.junctionS),
    graded: hash(t.raster.data, t.culvert, t.detail(0, 920).data),
    placement: hash(t.sites, t.distribution.decisions, t.unresolved, t.buildings, t.obstacles),
  }
}
export function modelSignature(source: WorldSource, previous?: ProjectEvaluation) {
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
export function driveSignature(doc: WorldDocument, t: Landscape, tape: Tape) {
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
