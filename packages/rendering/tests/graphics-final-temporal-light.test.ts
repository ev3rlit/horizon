import assert from 'node:assert/strict'
import test from 'node:test'
import { z } from 'zod'
import { createRecordingDevice, type RecordingDevice } from '../src/backend'
import { defineCall, library } from '../src/engine'
import * as f from '../src/features'
import {
  boxMesh,
  createRenderer,
  createTemporalView,
  sceneData,
  sceneHost,
  type RenderWorld,
  type TemporalTicket,
} from '../src/host'
import { compileSource, render, sourceFeature } from '../src/index'

// A saved v1 program with no knowledge of the three optional 04 parameters.
const original = {
  kind: 'rendering.source',
  version: 1,
  id: 'evening',
  contract: 'frame',
  program: {
    version: 1,
    compose: [
      { use: 'frame@1', options: {} },
      { use: 'sky@1', options: { shadowParts: 6, shadowHz: 8, environmentHz: 2 } },
      { use: 'resolve@1', options: { frames: 32, movingFrames: 10, clip: 1.25 } },
      { use: 'ao@1', options: {} },
      { use: 'blur@1', options: {} },
    ],
  },
}

const calls = library({
  'frame@1': defineCall(z.strictObject({}), () =>
    render.define(
      'frame',
      sceneData({ textureSize: 4 }),
      f.frame(),
      f.environmentSlots(),
      f.surfaces(),
      f.standardMaterial('stone'),
      f.lightingSlots(),
      f.surfaceShading(),
      f.deferredLighting(),
      f.geometry({ occlusion: false }),
      f.terrainSlots(),
      f.simpleToneMap(),
      f.present(),
    ),
  ),
  'sky@1': defineCall(f.skyLightingSchema, f.skyLighting),
  'resolve@1': sourceFeature(f.temporalResolve),
  'ao@1': sourceFeature(f.ambientOcclusion),
  'blur@1': sourceFeature(f.motionBlur),
})

const world: RenderWorld = {
  id: 'ridge',
  revision: 1,
  environment: {
    'weather.wind': [4, 0, -5],
    'weather.drift': [53, -94],
    'weather.cloudCoverage': 0.4,
  },
  textures: [],
  meshes: [boxMesh('rock')],
  surfaces: [{ id: 'stone', program: 'stone' }],
  instances: [{ id: 'rock', mesh: 'rock', surface: 'stone', position: [0, 0, 1] }],
  lights: [
    { id: 'sun', kind: 'directional', color: [1, 1, 1], illuminance: 85000, direction: [0, -1, 0] },
  ],
}

function uniforms(device: RecordingDevice, label: string) {
  const work = device.commands.find(
    (item) => (item.kind === 'compute' || item.kind === 'raster') && item.label === label,
  )
  assert.ok(work && (work.kind === 'compute' || work.kind === 'raster'))
  const bindings = work.kind === 'compute' ? work.bindings : work.batches[0].bindings
  const block = bindings.find((b) => b.name === 'uniforms')
  assert.ok(block?.kind === 'uniform' && block.values)
  return block.values
}

for (const compute of [true, false]) {
  test(`saved sky and temporal calls retain their defaults and reject mistyped opt-ins, compute=${compute}`, () => {
    const device = createRecordingDevice({ compute })
    try {
      const compile = (source: unknown) =>
        compileSource(JSON.stringify(source), calls, device.capabilities)
      const old = compile(original)
      if (!old.ok) assert.fail(JSON.stringify(old.error))
      const explicit = structuredClone(original)
      const [, sky, resolve] = explicit.program.compose
      Object.assign(sky.options, {
        litBounds: false,
        cacheWeatherGradients: false,
        aerialPrefixes: false,
      })
      Object.assign(resolve.options, {
        rejectDivergentHistory: false,
        freshBackground: false,
        limitMovingHighlights: false,
        thinGeometryOnly: false,
      })
      const off = compile(explicit)
      if (!off.ok) assert.fail(JSON.stringify(off.error))
      assert.equal(old.value.plan.hash, off.value.plan.hash)
      assert.deepEqual(old.value.origins, off.value.origins)
      for (const id of ['cloud.gradients', 'shadow.peaks', 'shadow.farPeaks'])
        assert.ok(!old.value.plan.resources.some((r) => r.resource.id === id))
      for (const [at, key] of [
        [1, 'aerialPrefixes'],
        [1, 'litBounds'],
        [1, 'cacheWeatherGradients'],
        [2, 'rejectDivergentHistory'],
        [2, 'freshBackground'],
        [2, 'limitMovingHighlights'],
        [2, 'thinGeometryOnly'],
      ] as const) {
        const broken = structuredClone(original)
        Object.assign(broken.program.compose[at].options, { [key]: 'false' })
        const result = compile(broken)
        assert.ok(!result.ok)
        assert.deepEqual(result.error.path.slice(0, 4), ['program', 'compose', at, 'options'])
      }
    } finally {
      device.dispose()
    }
  })

  test(`all four render scales preserve output history and completed light reads, compute=${compute}`, async () => {
    const device = createRecordingDevice({ compute })
    const renderer = createRenderer({ device, modules: [sceneHost(), f.shadowHost(), f.cloudHost()] })
    try {
      const selected = structuredClone(original)
      const [, sky, resolve] = selected.program.compose
      Object.assign(sky.options, { litBounds: true, cacheWeatherGradients: true })
      Object.assign(resolve.options, {
        rejectDivergentHistory: true,
        freshBackground: true,
        limitMovingHighlights: true,
        thinGeometryOnly: true,
      })
      const result = compileSource(JSON.stringify(selected), calls, device.capabilities)
      if (!result.ok) assert.fail(JSON.stringify(result.error))
      const { document, origins } = result.value
      const feature = document.features.find((item) => item.id === 'resolve.temporal')!
      assert.equal(feature.parameters.rejectDivergentHistory.value, true)
      assert.equal(feature.parameters.freshBackground.value, true)
      assert.equal(feature.parameters.limitMovingHighlights.value, true)
      assert.equal(feature.parameters.thinGeometryOnly.value, true)
      assert.deepEqual(origins.find((o) => o.id === 'cloud.layer')?.path, [
        'program',
        'compose',
        1,
        'options',
      ])
      const view = await renderer.view({
        id: 'camera',
        document,
        world,
        size: [197, 103],
        camera: { position: [0, 0, 4], rotation: [0, 0, 0, 1], near: 0.1, fov: 1 },
        cycleOrder: 'dependency',
        cycleBudget: 3,
      })
      const control = createTemporalView(view, { targetMs: 10, deviceGeneration: 1 })
      // Three completed 12-sample descents. Ticket 24 is withheld through the return to level 2.
      // A missing time and then the exact 80% boundary each break a run of 29 cheap samples.
      const dimensions = [
        [197, 103],
        [132, 69],
        [116, 61],
        [99, 52],
      ]
      const events: Record<number, string> = {
        11: 'over',
        23: 'over',
        36: 'over',
        66: 'missing',
        126: 'spare',
      }
      let held: TemporalTicket | undefined
      for (let seq = 0; seq <= 127; seq++) {
        const level = seq < 12 ? 0 : seq < 24 ? 1 : seq < 37 || seq === 127 ? 2 : 3
        const request = {
          seq,
          time: seq / 60,
          continuity: 'continuous' as const,
          sameProjectionModel: seq !== 37,
        }
        const ticket = await control.render(request)
        assert.equal(ticket.level, level, `request ${seq}`)
        if (seq === 24) held = ticket
        else {
          const ms = seq < 37 ? 11 : seq === 66 ? null : seq === 96 ? 8 : 7
          const measured = control.observe(ticket, ms)
          assert.equal(measured.reason, events[seq] ?? 'hold', `cost ${seq}`)
        }
        if (seq === 127) assert.equal(control.observe(held!, 11).reason, 'stale')
        if (seq === 12) assert.equal(await control.render(request), ticket)
        const report = view.inspect()
        assert.equal(report.execution.adopted, seq + 1)
        assert.deepEqual(report.renderSize, dimensions[level])
        const resource = (id: string) => report.resources.find((r) => r.id === id)!
        for (const id of ['scene.color', 'temporal.moving', 'temporal.marks'])
          assert.deepEqual(resource(id).size.slice(0, 2), dimensions[level])
        for (const id of ['temporal.color', 'temporal.surface', 'scene.resolved'])
          assert.deepEqual(resource(id).size.slice(0, 2), [197, 103])
        assert.equal(
          resource('cloud.gradients').estimatedBytes,
          4 * 2 * (64 ** 2 + 128 ** 2 + 256 ** 2) * 16,
        )
        assert.deepEqual(resource('shadow.peaks').size, [128, 128, 2])
        const temporal = uniforms(device, 'temporal.accumulate')
        const valid = seq === 0 || seq === 37 ? 0 : 1
        assert.deepEqual([temporal.valid_history, temporal.valid_surface], [[valid], [valid]])
        const cloud = uniforms(device, 'cloud.trace')
        assert.deepEqual(cloud.cloud_drifted, [53, -94])
        assert.deepEqual(cloud.cloud_wind, [4, -5])
        const reads = report.execution.reads!.filter((r) => r.resource === 'cloud.shadowShare')
        assert.deepEqual(reads.map((r) => r.pass).sort(), [
          'atmosphere.aerial',
          'lighting.direct',
          'volume.march',
        ])
        const [first] = reads
        for (const read of reads) {
          assert.ok(read.valid && read.producer === 'cloud.shadow')
          assert.deepEqual(
            [read.copy, read.next, read.mix, read.revision],
            [first.copy, first.next, first.mix, first.revision],
          )
        }
        // Two 3-piece requests complete the 6-piece map at frame 9. At frame 12 it is 3/60 s old.
        if (seq === 12) {
          assert.notEqual(first.copy, first.next)
          assert.ok(Math.abs(first.mix - 0.4) < 1e-6)
        }
        assert.ok(report.execution.cycles.reduce((sum, c) => sum + c.charged, 0) <= 3)
        device.clear()
      }
      control.dispose()
    } finally {
      renderer.dispose()
      assert.deepEqual(device.live, [])
      device.dispose()
    }
  })
}
