// P2-01 diagnostics. The recording device only tests compilation and submission.
import assert from 'node:assert/strict'
import test from 'node:test'
import { Ray, Vector3 } from 'three'
import { z } from 'zod'
import { collection, compile, execute, inputs } from 'everlight-engine/operation'
import {
  combineAssembly,
  materializeModel,
  openModelSource,
  type ModelArtifact,
} from 'everlight-engine/modeling'
import type { Result } from 'everlight-engine/result'
import { crateSource } from '../../../examples/procedural-modeling/crate.ts'
import { engineShapes, engineSource } from '../../../examples/procedural-modeling/engine.ts'
import { cameraFor, inspection } from '../../../examples/procedural-modeling/verify-scene.ts'
import { createRecordingDevice } from '../../../packages/rendering/src/backend'
import { declareField, fields, withLevels } from '../../../packages/rendering/src/features'
import {
  color,
  defineMaterial,
  field,
  layer,
  point,
  surface,
} from '../../../packages/rendering/src/features/material'
import { createRenderer, inspectRender, lookAt, modelWorld } from '../../../packages/rendering/src/host'
import { parseDocument, render, serializeDocument } from '../../../packages/rendering/src/index'
// Internal observation point, like packages/rendering/tests/scene-pack.test.ts.
import { createScenePack } from '../../../packages/rendering/src/scene/pack'
import { corridorSource } from './p2-input.mts'

function value<T>(r: Result<T>) {
  if (!r.ok) assert.fail(JSON.stringify(r.error))
  return r.value
}
function artifact(source: unknown) {
  const { parts, plan } = value(openModelSource(source))
  return value(materializeModel(parts, plan.revision))
}
const crate = artifact(crateSource(10))

test('P2-D: an equal-priority cutoff exposes the order of the two regions', (t) => {
  const schema = { rows: z.array(z.object({ site: z.string(), priority: z.number() })) }
  const { rows } = inputs(schema)
  const candidates = [
    { site: '3:0', priority: 1 },
    { site: '4:0', priority: 1 },
  ]
  const first = (tieBreak: boolean) => {
    const order = [collection.desc('priority')]
    if (tieBreak) order.push(collection.asc('site'))
    const plan = value(
      compile(collection.limit(collection.sortBy(rows, ...order), 1), { inputs: schema }),
    )
    return [candidates, candidates.toReversed()].map(
      (rows) => value(execute(plan, { inputs: { rows } }))[0].site,
    )
  }
  const priorityOnly = first(false),
    byKey = first(true)
  assert.deepEqual(priorityOnly, ['3:0', '4:0'])
  assert.deepEqual(byKey, ['3:0', '3:0'])
  t.diagnostic(JSON.stringify({ priorityOnly, byKey }))
})

// A diagnostic value chosen by source part, independent of the index assigned to its draw.
function painted(model: ModelArtifact, id: string) {
  return modelWorld(model, {
    id,
    paint: ({ part }) => ({ program: 'sample', extra: [part === 'm4' ? 0.75 : 0.25] }),
  })
}

test('P2-A/D: identical part and placement, different renderer random after splitting', (t) => {
  function observe(first: number) {
    const model = artifact(corridorSource(first, 8))
    const draw = model.instances.find((d) => d.part === 'm4')!
    const pack = createScenePack()
    pack.sync(painted(model, 'floor'), {}, 0)
    const table = pack.table('instances')
    const i = pack.slotOf(draw.id)!
    const surfaceIndex = table.read(i, 'surface')[0]
    return {
      draw: draw.id,
      position: draw.matrix.slice(9),
      random: table.read(i, 'random')[0],
      supplied: pack.table('surfaces').read(surfaceIndex, 'extra0')[0],
    }
  }
  const whole = observe(0),
    right = observe(4)
  assert.deepEqual(whole.position, [45, 0, 3])
  assert.deepEqual(right.position, whole.position)
  assert.deepEqual([whole.draw, right.draw], ['draw4', 'draw0'])
  assert.notEqual(whole.random, right.random)
  assert.deepEqual([whole.supplied, right.supplied], [0.75, 0.75])
  t.diagnostic(JSON.stringify({ whole, right }))
})

test('P2-B/D: one field slot and UV layer link for B01 and all eight B03 inputs', async (t) => {
  const wear = fields.remap(fields.altitude(), [0, 4])
  const contract = { slot: true, unit: 'normalized', range: [0, 1] } as const
  // The default space for surface.* is XZ. A height-dependent field needs world space.
  assert.throws(() => declareField('surface.wear', wear, contract), /depends on the height/)
  const mask = field.line(field.subtract(field.coordinate('x', point.uv()), 0.5), 0.02)
  const sample = defineMaterial(
    'sample',
    surface.layers(
      surface.of({ color: color.surface(), roughness: field.slot('surface.wear') }),
      layer(surface.of({ metallic: 1 }), field.multiply(field.extra(0), mask)),
    ),
  )
  const doc = render.define(
    'sampleView',
    inspection,
    declareField('surface.wear', wear, { ...contract, space: 'world' }),
    sample,
  )
  const document = parseDocument(serializeDocument(doc))
  const corridor = artifact(corridorSource())
  const position = [40, 25, 50] as const
  const floorCamera = {
    ...cameraFor('armor', 'still'),
    position,
    rotation: lookAt(position, [40, 0, 3]),
    fov: 1,
  }
  for (const [id, model, camera, meshes, instances] of [
    ['crate', crate, cameraFor('crate', 'still'), 3, 3],
    ['corridor', corridor, floorCamera, 1, 8],
  ] as const) {
    const world = painted(model, id)
    assert.deepEqual([world.meshes.length, world.instances.length], [meshes, instances])
    assert.ok(world.surfaces.every((s) => s.program === 'sample'))
    for (const compute of [false, true]) {
      const device = createRecordingDevice({ compute })
      const renderer = createRenderer({ device })
      try {
        const view = await renderer.view({ id, world, document, camera, size: [160, 90], jitter: false })
        view.render({ time: 0, delta: 1 / 60 })
        const frames = inspectRender(view, 'timings')
        assert.ok(frames.execution.submitted)
        const draws = device.commands.flatMap((c) =>
          c.kind === 'raster' ? c.batches.map((b) => b.pipeline) : [],
        )
        assert.ok(draws.some((p) => p.startsWith('geometry.draw/sample#')))
        t.diagnostic(
          JSON.stringify({
            id,
            language: device.language,
            meshes,
            instances,
            submitted: frames.execution.submitted,
          }),
        )
      } finally {
        renderer.dispose()
        device.dispose()
      }
    }
  }
})

test('P2-D: default index reduction changes the B01 center ray', (t) => {
  const casing = crate.instances.find((d) => d.part === 'casing')!
  const world = modelWorld(crate)
  const meshId = world.instances.find((i) => i.id === casing.id)!.mesh
  const mesh = world.meshes.find((m) => m.id === meshId)!
  function hits(indices: Uint32Array, x: number) {
    const ray = new Ray(new Vector3(x, 8, 0), new Vector3(0, -1, 0))
    const at = (i: number) => new Vector3().fromArray(mesh.positions, indices[i] * 3)
    const ys = new Set<number>()
    for (let i = 0; i < indices.length; i += 3) {
      const hit = ray.intersectTriangle(at(i), at(i + 1), at(i + 2), false, new Vector3())
      if (hit) ys.add(Number(hit.y.toFixed(5)))
    }
    return [...ys].sort((a, b) => a - b)
  }
  const samples = [mesh, ...withLevels(mesh).levels!].map(({ indices }) => ({
    triangles: indices.length / 3,
    center: hits(indices, 0),
    inside: hits(indices, 0.59),
    outside: hits(indices, 0.61),
  }))
  assert.deepEqual(samples[0], { triangles: 64, center: [], inside: [], outside: [-6, -2] })
  assert.equal(samples[1].triangles, 26)
  assert.deepEqual(samples[1].center, [-6, -2])
  assert.deepEqual(samples[1].inside, [])
  t.diagnostic(JSON.stringify(samples))
})

test('P2-D: equal display geometry cannot certify the B02 attachments', (t) => {
  const shapes = engineShapes()
  const source = engineSource({ tallBolt: 'bolt3' })
  const linked = value(combineAssembly(source, shapes))
  const unlinked = value(combineAssembly({ ...source, attachments: [] }, shapes))
  assert.deepEqual([linked.attachments.length, unlinked.attachments.length], [11, 10])
  assert.deepEqual(value(materializeModel(linked.parts, 1)), value(materializeModel(unlinked.parts, 1)))
  const missing = linked.attachments.filter(
    (a) => !unlinked.attachments.some((b) => a.from === b.from && a.to === b.to),
  )
  assert.equal(missing.length, 1)
  t.diagnostic(JSON.stringify(missing[0]))
})
