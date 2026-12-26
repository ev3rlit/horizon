// 03 graphics integration. No browser, GPU or Passage assets are used.
// Run from the repository root with node --import tsx docs/features/graphics/v1/contract.check.mjs
import assert from 'node:assert/strict'
import { z } from 'zod'
import { readFileSync } from 'node:fs'
import {
  axis,
  compileField,
  lattice,
  point,
  scalarField,
  space,
} from '../../../../packages/engine/src/field/index.ts'
import { cadence } from '../../../../packages/engine/src/signals/index.ts'
import { range } from '../../../../packages/engine/src/units/index.ts'
import {
  fieldRaster,
  linkRendering,
  openPresentation,
  frameEvidence,
  presentationSamples,
} from '../../../../packages/rendering/src/integration/index.ts'
import { defineFeature, frequency, library } from '../../../../packages/engine/src/composition/index.ts'
import {
  compileSource,
  createSourceEditor,
  expandSource,
  render,
  remove,
  sourceFeature,
} from '../../../../packages/rendering/src/index.ts'
import { createRecordingDevice } from '../../../../packages/rendering/src/backend.ts'
import {
  createRenderer,
  createTemporalView,
  temporalGroup,
  inspectRender,
  sceneData,
  sceneHost,
  lookAt,
  boxMesh,
} from '../../../../packages/rendering/src/host/index.ts'
import * as f from '../../../../packages/rendering/src/features/index.ts'
import {
  surface,
  layer,
  mask,
  defineMaterial,
} from '../../../../packages/rendering/src/features/material/index.ts'

function take(r) {
  if (!r.ok) assert.fail(JSON.stringify(r.error))
  return r.value
}

// A static sphere, as a second kind of opaque writer alongside terrain and a mesh.
// No implicit depth from colour or alpha. All four attachments belong to the same hit.
const sphere = () =>
  f.opaqueHit({
    id: 'test.sphere',
    passId: 'test.hit',
    description: 'Analytic surface',
    program: {
      uses: ['frame.position', 'gbuffer.codec', 'frame.motion'],
      code: `
      struct Hit {
        @builtin(frag_depth) depth:f32,
        @location(0) albedo:vec4f,
        @location(1) normal:vec4f,
        @location(2) material:vec4f,
        @location(3) motion:vec4f,
      }
      @fragment fn fragment(in:Screen) -> Hit {
        let ray = frame_ray(in.uv);
        let center = vec3f(0.5, 1.0, 0.0) - vec3f(view.cell)*1024.0 - view.origin;
        let b = dot(ray,center);
        let d = b*b - dot(center,center) + 1.0;
        if (d < 0.0) { discard; }
        let first = b - sqrt(d);
        let p = ray * select(b + sqrt(d), first, first * dot(ray, view.forward) >= view.near);
        let z = dot(p,view.forward);
        if (z < view.near) { discard; }
        let q = view.stableViewProjection * vec4f(p,1.0);
        let r = view.previousViewProjection * vec4f(p,1.0);
        let motion = frame_motion(q.xyw,r.xyw);
        return Hit(view.near/z, vec4f(0.3,0.4,0.5,1.0),
          gbuffer_pack_normal(normalize(p-center),0.6,0.0),
          gbuffer_pack_material(MODEL_STANDARD,0.0,0.0,motion.z),
          vec4f(motion.xy,0.0,0.0));
      }`,
    },
  })

const empty = z.strictObject({})
const window = {
  space: 'ground',
  revision: 1,
  centerXZ: [0, 0],
  cells: 8,
  stepM: 0.125,
  edgeCells: 1,
  protectedRadiusM: 0.2,
}
const registry = (ground = f.groundDocument) =>
  library({
    'frame@1': defineFeature(empty, () =>
      render.define(
        'base',
        sceneData({ textureSize: 4 }),
        f.frame(),
        f.environmentSlots(),
        f.surfaces(),
        f.standardMaterial('standard'),
        f.lightingSlots(),
        f.surfaceShading(),
        f.deferredLighting(),
        f.bilinearResolve(),
        f.autoExposure(),
        f.colorGrading(),
        f.toneMapping(),
        f.present(),
      ),
    ),
    'mesh@1': sourceFeature(f.geometry),
    'sphere@1': defineFeature(empty, sphere),
    'ground@1': defineFeature(z.strictObject({ filter: z.enum(['linear', 'cubic']) }), ({ filter }) =>
      render.define(
        'bed',
        ground({ size: [9, 9], quads: 8, refinement: 3, filter, relief: 1 }, window),
        f.terrainMaterial(
          defineMaterial(
            'soil',
            surface.wet(
              surface.layers(
                surface.of({ roughness: 0.8 }),
                layer(surface.of({ roughness: 0.61 }), mask.invert(mask.slope(20, 45))),
                layer(
                  surface.of({ roughness: 0.94 }),
                  mask.multiply(mask.slope(), mask.slot('environment.snow')),
                ),
              ),
              mask.slot('environment.wetness'),
            ),
          ),
        ),
      ),
    ),
    'wet@1': f.sourceField,
    'casters@1': defineFeature(empty, () => f.terrainShadows({ cascades: 2 })),
    'sky@1': defineFeature(f.skyLightingSchema, f.skyLighting),
    'ao@1': sourceFeature(f.ambientOcclusion),
    'drop@1': defineFeature(empty, () => remove('resolve.bilinear', 'feature')),
    'resolve@1': sourceFeature(f.temporalResolve),
    'blur@1': sourceFeature(f.motionBlur),
  })
const calls = registry()
const use = (key, options = {}) => calls.use(key + '@1', options)
const wet = (value) =>
  use('wet', {
    operatorVersion: 1,
    id: 'environment.wetness',
    field: value,
    contract: { range: [0, 1] },
  })
const make = (changes = [], wetness = 0.5, sky = true) =>
  JSON.parse(
    JSON.stringify({
      kind: 'rendering.source',
      contract: 'frame',
      version: 1,
      id: 'common',
      bindings: [
        { source: 'bed', target: 'terrain.heights', kind: 'raster', sample: 'hold' },
        { source: 'detail', target: 'ground.offset', kind: 'raster', sample: 'hold' },
      ],
      program: {
        version: 1,
        compose: [
          use('frame'),
          use('mesh', { occlusion: false }),
          use('sphere'),
          use('ground', { filter: 'linear' }),
          wet(wetness),
          ...(sky ? [use('sky'), use('casters'), use('ao')] : []),
          ...changes,
        ],
      },
    }),
  )
const temporal = [use('drop'), use('resolve'), use('blur')]
const scene = {
  id: 'test',
  revision: 1,
  environment: { 'weather.wind': [3, 0, 2], 'weather.cloudCoverage': 0.4 },
  textures: [],
  meshes: [boxMesh('cube')],
  surfaces: [{ id: 'stone', program: 'standard' }],
  instances: [{ id: 'stone', mesh: 'cube', surface: 'stone', position: [0, 0.6, 1] }],
  lights: [
    { id: 'sun', kind: 'directional', color: [1, 1, 1], illuminance: 90000, direction: [0, -1, 0] },
  ],
}
const camera = { position: [0, 2, 5], rotation: lookAt([0, 2, 5], [0, 1, 0]), near: 0.04, fov: 1 }
const cases = JSON.parse(readFileSync(new URL('./contract.cases.json', import.meta.url), 'utf8'))
const spaceXZ = space('ground', 'm')
const heightPort = (id) => ({
  id,
  quantity: 'height',
  components: ['value'],
  domain: { space: spaceXZ, axes: ['x', 'z'] },
  port: {
    direction: 'both',
    space: 'ground',
    range: range('m', -20000, 20000),
    clock: cadence('sim', frequency(60)),
  },
})
const ports = {
  outputs: { bed: heightPort('bed'), detail: heightPort('detail') },
  inputs: {
    'terrain.heights': heightPort('terrain.heights'),
    'ground.offset': heightPort('ground.offset'),
  },
}
const {
  centersM,
  spacingM: h,
  halfWidthInSteps: k,
  offsetM: [dx, dz],
  heightM,
  epsilonM,
} = cases.ground
function planeAt(center, count = 2 * k + 1, h = cases.ground.spacingM, bump = 0, elevation = 1) {
  const line = axis(center - k * h, center + (count - 1 - k) * h, count)
  const data = Array.from(
    { length: count * count },
    (_, i) =>
      elevation +
      (i === k * count + k ? bump : 0) +
      h * (2 * ((i % count) - k) + (Math.floor(i / count) - k)),
  )
  return compileField(scalarField(lattice(spaceXZ, line, line), 'm', data, { edge: 'clamp' }))
}
for (const c of centersM) {
  const field = planeAt(c)
  const p = point(spaceXZ, c + dx, c + dz)
  const grid = take(fieldRaster(field, heightPort('bed')))
  const graphics = f.groundOf(grid, { filter: 'linear' })
  for (const got of [
    take(field.read(p)).value,
    graphics.height(p.x, p.z),
    f.sampleRaster(grid, p.x, p.z, { filter: 'linear' }),
  ])
    assert.ok(Math.abs(got - heightM) <= epsilonM)
}
const badAxes = heightPort('bed')
badAxes.domain.axes.reverse()
assert.equal(fieldRaster(planeAt(0), badAxes).ok, false)
console.log('height field / raster / ground', centersM, heightM)

// Hand-computed expectations. These are CPU reference cases, not rendered pixels.
const d = cases.depth
const hit = d.nearM / (d.rayLengthM * d.forwardDot)
assert.equal(hit, d.expected)
const depths = [
  ['mesh', d.nearM / d.meshForwardM],
  ['hit', hit],
]
for (const pair of [depths, [...depths].reverse()])
  assert.equal(pair.reduce((a, b) => (a[1] > b[1] ? a : b))[0], d.winner)
const m = cases.motion
m.expected.forEach((v, i) => assert.ok(Math.abs(m.current[i] - m.previous[i] - v) < 1e-7))
for (const row of cases.history) {
  const last = {
    time: row.from,
    continuity: 'continuous',
    sameScope: true,
    sameProjectionModel: true,
    scale: [1, 1],
  }
  const next = {
    ...last,
    time: row.to,
    ...(row.reason === 'scaleOnly' ? { scale: [2, 3] } : { continuity: row.reason }),
  }
  assert.equal(f.historyStep(last, next).storage, row.expected)
}
const light = cases.shadow
for (const [i, t] of light.transmission.entries()) {
  const direct = light.unoccluded * light.visibility * t
  assert.equal(direct, light.fogDirect[i])
  assert.equal(direct * light.contact, light.surfaceDirect[i])
}
console.log('reference cases', d.winner, cases.history.length, light.surfaceDirect)
take(expandSource(make(), registry(f.terrain)))
const cut = take(
  f.planGround({ base: planeAt(0, 9, 1), fine: planeAt(0, 9, h, 0.08), window, relief: 1 }),
)
assert.ok(Math.abs(cut.maxOffsetM - 0.08) < epsilonM)
const moved = take(
  f.planGround({
    base: cut.bed,
    fine: planeAt(2, 9, h, 0.08, 7),
    window: f.moveGroundWindow(window, 2, 2, 2),
    relief: 1,
  }),
)
const rule = take(
  f.compileScatter({
    id: 'pebbles',
    mesh: 'cube',
    surface: 'stone',
    revision: 1,
    spacing: 0.35,
    seed: 371,
    density: 0.7,
    minDistance: 0.19,
  }),
)
const ground = f.groundOf(take(fieldRaster(cut.bed, ports.outputs.bed)), { filter: 'linear' })
const scattered = take(rule.place({ minX: -2, minZ: -2, maxX: 2, maxZ: 2 }, { ground }))
assert.ok(scattered.length > 0)
const world = { ...scene, instances: [...scene.instances, ...scattered] }
const invalid = expandSource(make([], [0.5, 0.5]), calls)
assert.equal(invalid.error.code, 'render.fieldContract')
assert.deepEqual(invalid.error.path, ['program', 'compose', 4, 'options'])
const scope = { id: 'test', generation: 1 }
const commit = (tick) => ({ scope, tick, at: tick * 1000, state: {}, outputs: [], stopped: false })
const { fps, partsPerFrame, frames } = cases.lightCadence

for (const compute of [true, false]) {
  const device = createRecordingDevice({ compute })
  const caps = device.capabilities
  let renderer, binding
  try {
    const constrained = compileSource(
      make(temporal),
      calls,
      {
        ...caps,
        limits: { ...caps.limits, colorAttachments: 3 },
      },
      ports,
    )
    assert.equal(constrained.ok, false)
    assert.equal(constrained.error.code, 'render.attachments')
    assert.equal(constrained.error.context.pass, 'geometry.draw')
    assert.equal(constrained.error.context.use, 'mesh@1')
    assert.deepEqual(constrained.error.path, ['program', 'compose', 1, 'options'])
    console.log(
      device.language,
      'three color outputs',
      constrained.error.code,
      constrained.error.context.use,
    )
    const foundation = take(compileSource(JSON.stringify(make([], 0.5, false)), calls, caps, ports))
    assert.equal(take(f.checkFrame(foundation.document, caps)).hash, foundation.plan.hash)
    assert.ok(!foundation.plan.passes.some((p) => p.pass.id === 'lighting.occlusion'))
    const spatial = take(compileSource(make(), calls, caps, ports))
    assert.equal(take(f.checkFrame(spatial.document, caps)).hash, spatial.plan.hash)
    assert.deepEqual(
      foundation.origins.find((o) => o.id === 'terrain'),
      spatial.origins.find((o) => o.id === 'terrain'),
    )
    assert.ok(spatial.plan.passes.some((p) => p.pass.id === 'resolve.bilinear'))
    const duplicate = compileSource(make([use('resolve')]), calls, caps, ports)
    assert.equal(duplicate.error.code, 'render.ambiguousOrder')
    const linked = take(linkRendering(make(temporal), calls, ports, caps))
    const direct = take(f.checkFrame(linked.document, caps))
    assert.equal(direct.hash, linked.plan.hash)
    assert.deepEqual(
      spatial.origins.find((o) => o.id === 'terrain'),
      linked.origins.find((o) => o.id === 'terrain'),
    )
    assert.ok(!spatial.plan.passes.some((p) => p.pass.id === 'motionBlur.apply'))
    assert.ok(linked.origins.some((o) => o.id === 'resolve.temporal' && o.use === 'resolve@1'))
    assert.deepEqual(
      direct.passes.map((p) => p.pass.id),
      linked.plan.passes.map((p) => p.pass.id),
    )
    assert.deepEqual(
      linked.origins,
      take(compileSource(JSON.stringify(make(temporal)), calls, caps, ports)).origins,
    )
    const provider = {
      read: ({ tick }) => ({
        ok: true,
        value: {
          bed: tick === 2 ? planeAt(0, 17) : cut.bed,
          detail: tick === 3 ? moved.detail : cut.detail,
        },
      }),
      dispose() {},
    }
    binding = take(linked.open({ scope, clock: 'sim', provider }))
    take(binding.publish(commit(1)))
    assert.equal(binding.publish(commit(2)).error.code, 'render.fieldContract')
    const pinned = take(binding.pin())
    assert.equal(pinned.tick, 1)
    const boundWorld = pinned.apply(world)
    renderer = createRenderer({
      device,
      modules: [
        sceneHost(),
        f.cloudHost(),
        f.shadowHost({ changes: ['terrain.casters.changes'] }),
        ...binding.modules,
        f.terrainHost({ material: 'soil' }),
      ],
    })
    // Cancel while a real view is preparing. Disposal must release the late candidate.
    let released = 0
    const editor = createSourceEditor(
      ({ document }) =>
        renderer.view({ id: 'candidate', document, world: boundWorld, camera, size: [160, 90] }),
      (item) => {
        released++
        item.dispose()
      },
    )
    const pending = editor.update(linked)
    editor.dispose()
    assert.equal((await pending).error.code, 'render.superseded')
    assert.equal(released, 1)
    assert.equal(editor.read(), undefined)
    for (const built of [foundation, spatial]) {
      const preview = await renderer.view({
        id: 'preview',
        document: built.document,
        world: boundWorld,
        camera,
        size: [160, 90],
        cycleOrder: 'dependency',
        cycleBudget: partsPerFrame,
      })
      try {
        preview.render({ time: 0, delta: 0, cut: true })
        assert.ok(
          preview.inspect().passes.some((p) => p.pass === 'resolve.bilinear' && p.state === 'ran'),
        )
      } finally {
        preview.dispose()
      }
    }
    for (const test of cases.resolutions) {
      const view = await renderer.view({
        id: 'test' + test.render[0],
        document: linked.document,
        world: boundWorld,
        camera,
        size: cases.output,
        scale: test.scale,
        cycleOrder: 'dependency',
        cycleBudget: partsPerFrame,
      })
      let blends = 0
      for (let i = 0; i < frames; i++) {
        view.render({ time: i / fps, delta: i ? 1 / fps : 0, cut: i === 0 })
        const { execution } = view.inspect()
        const reads = execution.reads.filter(
          (r) => r.resource === 'cloud.shadowShare' && light.consumers.includes(r.pass),
        )
        assert.deepEqual(reads.map((r) => r.pass).sort(), [...light.consumers].sort())
        assert.ok(reads.every((r) => r.valid))
        const keys = reads.map(({ copy, next, mix, revision }) =>
          JSON.stringify([copy, next, mix, revision]),
        )
        assert.equal(new Set(keys).size, 1)
        if (reads[0].copy !== reads[0].next && reads[0].mix > 0 && reads[0].mix < 1) blends++
      }
      const report = inspectRender(view)
      const resource = (id) => report.resources.find((x) => x.id === id)
      const implementation = report.capabilities.selected.find(
        (x) => x.feature === 'geometry',
      ).implementation
      assert.equal(implementation, compute ? 'compute' : 'host')
      const order = report.passes.map((x) => x.id)
      assert.ok(!order.includes('resolve.bilinear'))
      const expected = [
        'lighting.direct',
        'temporal.prepare',
        'temporal.accumulate',
        'temporal.sharpen',
        'motionBlur.apply',
        'toneMapping',
        'present.show',
      ]
      assert.deepEqual(
        order.filter((x) => expected.includes(x)),
        expected,
      )
      for (const id of [
        'scene.depth',
        'gbuffer.albedo',
        'gbuffer.normal',
        'gbuffer.material',
        'gbuffer.motion',
      ])
        assert.deepEqual([...resource(id).producers].sort(), cases.writers)
      for (const id of [
        'scene.depth',
        'gbuffer.albedo',
        'gbuffer.normal',
        'gbuffer.material',
        'gbuffer.motion',
        'scene.color',
        'lighting.occlusion',
        'temporal.marks',
      ]) {
        assert.deepEqual([resource(id).width, resource(id).height], test.render)
      }
      for (const id of ['scene.resolved', 'temporal.color', 'temporal.surface', 'display.color'])
        assert.deepEqual([resource(id).width, resource(id).height], cases.output)
      assert.equal(resource('scene.color').estimatedBytes, test.colorBytes)
      assert.ok(blends > 0)
      console.log(
        device.language,
        implementation,
        test.render,
        test.colorBytes,
        'frames',
        frames,
        'blends',
        blends,
      )
      view.dispose()
    }
    // Change scale within one view. Observe the actual history flags bound to accumulation.
    const { output, sequence } = cases.resize
    const resizing = await renderer.view({
      id: 'resize',
      document: linked.document,
      world: boundWorld,
      camera,
      size: output,
      cycleOrder: 'dependency',
      cycleBudget: partsPerFrame,
    })
    const observed = []
    for (const [seq, sample] of sequence.entries()) {
      await resizing.update({ scale: sample.scale })
      const start = device.commands.length
      resizing.render({ time: (frames + seq) / fps, delta: sample.cut ? 0 : 1 / fps, cut: sample.cut })
      const report = resizing.inspect()
      assert.deepEqual(report.renderSize, sample.render)
      assert.deepEqual(report.outputSize, output)
      const jobs = device.commands
        .slice(start)
        .filter(
          (item) =>
            (item.kind === 'compute' || item.kind === 'raster') && item.label === 'temporal.accumulate',
        )
      assert.equal(jobs.length, 1)
      const work = jobs[0]
      const bindings = work.kind === 'compute' ? work.bindings : work.batches[0].bindings
      const uniforms = bindings.find((b) => b.kind === 'uniform' && b.values?.valid_history)?.values
      assert.ok(uniforms)
      assert.equal(uniforms.valid_history[0], sample.history)
      assert.equal(uniforms.valid_surface[0], sample.history)
      observed.push(uniforms.valid_history[0])
    }
    console.log(device.language, 'resize and cut', observed)
    // Synthetic delayed costs test the decision and view update together. They do not measure hardware.
    const control = createTemporalView(resizing, { targetMs: 10, deviceGeneration: 1 })
    try {
      for (let seq = 0; seq < 13; seq++) {
        const ticket = await control.render({ seq, time: 2 + seq / fps, continuity: 'continuous' })
        const decision = control.observe(ticket, seq < 9 ? 9 : 11)
        if (seq === 11) assert.equal(decision.reason, 'over')
        if (seq === 12) {
          assert.deepEqual(resizing.inspect().renderSize, sequence[2].render)
          assert.equal(ticket.storage, 'revalidate')
          assert.equal(control.observe(ticket, 0).reason, 'stale')
        }
      }
    } finally {
      control.dispose()
    }
    resizing.dispose()

    const display = take(openPresentation({ id: 'screen', generation: 1 }, binding))
    const views = await Promise.all(
      ['walk', 'bike'].map((id) =>
        renderer.view({
          id,
          document: linked.document,
          world: boundWorld,
          camera,
          size: [160, 90],
          cycleOrder: 'dependency',
          cycleBudget: partsPerFrame,
        }),
      ),
    )
    const controllers = views.map((view, initial) =>
      createTemporalView(view, { targetMs: 10, deviceGeneration: view.deviceGeneration, initial }),
    )
    try {
      for (let seq = 0; seq < 2; seq++) {
        if (seq === 1) take(binding.publish(commit(3)))
        const current = take(binding.pin())
        const extracted = {
          scope,
          tick: current.tick,
          at: current.stamp.at,
          world,
          revisions: { bed: cut.revision, detail: seq ? moved.revision : cut.revision, weather: 1 },
        }
        assert.deepEqual(current.raster('ground.offset').origin, seq ? moved.originXZ : cut.originXZ)
        assert.deepEqual(pinned.raster('ground.offset').origin, cut.originXZ)
        const request = { seq, time: 4 + seq / fps, continuity: 'continuous' }
        const prepared = await Promise.all(
          controllers.map((c, i) =>
            c.prepare({ ...request, ...(seq && i ? { continuity: 'cameraCut' } : {}) }),
          ),
        )
        const frame = {
          ...temporalGroup(prepared),
          views,
          world,
          extracted,
          committedThrough: current.stamp.at,
          cycleBudget: partsPerFrame,
        }
        const stale = await display.render({
          ...frame,
          extracted: { ...extracted, scope: { ...scope, generation: 0 } },
        })
        assert.equal(stale.error.code, 'render.staleInput')
        const accepted = take(await display.render(frame))
        assert.equal(accepted.inputTick, seq ? 3 : 1)
        assert.equal(accepted.stamp.revision, seq + 1)
        assert.ok(views.every((view) => view.plan.hash === linked.plan.hash))
        assert.deepEqual(accepted.revisions, extracted.revisions)
        assert.deepEqual(
          presentationSamples(accepted, prepared).map((s) => s.scale),
          [
            [1, 1],
            [2, 3],
          ],
        )
        const evidence = frameEvidence(accepted.group, linked)
        for (const id of ['walk', 'bike']) {
          const hit = evidence.find((e) => e.owner === id && e.pass === 'test.hit')
          assert.deepEqual(hit.sourcePath, ['program', 'compose', 2, 'options'])
          assert.equal(hit.sequence, seq)
          assert.equal(hit.deviceGeneration, 1)
          assert.equal(
            evidence.find((e) => e.owner === id && e.pass === 'geometry.draw').implementation,
            compute ? 'compute' : 'host',
          )
        }
        const keys = accepted.group.submissions.map((s) => s.submission)
        assert.equal(new Set(keys).size, keys.length)
        const tickets = controllers.map((c) => c.accept(accepted.group))
        if (seq)
          assert.deepEqual(
            tickets.map((t) => t.cut),
            [false, true],
          )
        assert.deepEqual(take(await display.render(frame)).group, accepted.group)
        assert.equal(
          (await display.render({ ...frame, extracted: { ...extracted, revisions: { bed: 3 } } })).error
            .code,
          'render.frameIdentity',
        )
        console.log(
          device.language,
          'group',
          seq,
          keys,
          tickets.map((t) => t.cut),
        )
      }
    } finally {
      display.dispose()
      for (const c of controllers) c.dispose()
      for (const v of views) v.dispose()
    }
  } finally {
    try {
      renderer?.dispose()
      binding?.dispose()
      assert.equal(device.live.length, 0)
    } finally {
      device.dispose()
    }
  }
}
