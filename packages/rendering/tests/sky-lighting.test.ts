import assert from 'node:assert/strict'
import test from 'node:test'
import { createRecordingDevice } from '../src/device/recording'
import { defineCall, library } from '../src/engine'
import * as f from '../src/features'
import { inspectCloudShadow } from '../src/features/cloud'
import { ambientOcclusion, skyLighting, skyLightingSchema } from '../src/features/lighting'
import { validateCasterLayers } from '../src/features/shadow/layers'
import {
  boxMesh,
  createRenderer,
  lookAt,
  sceneData,
  sceneHost,
  type Camera,
  type RenderWorld,
  type ViewReport,
} from '../src/host'
import { compilePlan, expandSource, render, sourceFeature, type DocumentPart } from '../src/index'
import { fault } from '../src/ir/fault'
import { linkProgram } from '../src/shader'
import { codeOf } from './host-kit'
import visibility from './gpu/lighting-visibility.scene'

const world: RenderWorld = {
  id: 'sky',
  revision: 1,
  environment: { 'weather.wind': [3, 0, 2], 'weather.cloudCoverage': 0.4 },
  textures: [],
  meshes: [boxMesh('box')],
  surfaces: [{ id: 'object', program: 'standard' }],
  instances: [{ id: 'box', mesh: 'box', surface: 'object', position: [0, 0.6, 1] }],
  lights: [
    { id: 'sun', kind: 'directional', color: [1, 1, 1], illuminance: 90000, direction: [0, -1, 0] },
  ],
}
const camera: Camera = {
  position: [0, 2, 5],
  rotation: lookAt([0, 2, 5], [0, 1, 0]),
  near: 0.04,
  fov: 1,
}
const scene = (...parts: DocumentPart[]) =>
  render.define(
    'weather',
    sceneData({ textureSize: 4 }),
    f.frame(),
    f.environmentSlots(),
    f.surfaces(),
    f.standardMaterial('standard'),
    f.lightingSlots(),
    f.surfaceShading(),
    f.deferredLighting(),
    f.geometry({ occlusion: false }),
    f.bilinearResolve(),
    f.simpleToneMap(),
    f.present(),
    ...parts,
  )
const weather = scene(f.terrainSlots(), skyLighting(), ambientOcclusion())
const modules = [sceneHost(), f.cloudHost(), f.shadowHost()]

test('sky and ambient visibility are editable calls with checked units and bounds', () => {
  const calls = library({
    'sky@1': defineCall(skyLightingSchema, skyLighting),
    'occlusion@1': sourceFeature(ambientOcclusion),
  })
  const source = {
    kind: 'rendering.source',
    version: 1,
    id: 'light',
    program: {
      version: 1,
      compose: [
        calls.use('sky@1', { cascades: 3, shadowHz: 4 }),
        calls.use('occlusion@1', { samples: 6 }),
      ],
    },
  }
  const result = expandSource(JSON.parse(JSON.stringify(source)), calls)
  assert.ok(result.ok)
  const { document, origins } = result.value
  const shadow = document.features.find((x) => x.id === 'shadow.cascaded')!
  assert.equal(shadow.parameters.count.value, 3)
  assert.equal(document.features.find((x) => x.id === 'cloud.shadows')!.parameters.rate.value, 4)
  assert.equal(document.features.find((x) => x.id === 'lighting.occlusion')!.parameters.samples.value, 6)
  assert.ok(origins.some((item) => item.use === 'sky@1' && item.id === 'shadow.cascaded'))
  for (const invalid of [
    { weatherHz: -1 },
    { domeHz: 0 },
    { shadowHz: 0 },
    { environmentHz: 0 },
    { cascades: 1.5 },
    { shadowParts: 0 },
  ])
    assert.throws(() => skyLighting(invalid), codeOf('render.parameter'))
  for (const invalid of [
    { radiusM: 0 },
    { radiusM: Infinity },
    { samples: 3 },
    { samples: 33 },
    { samples: 4.5 },
    { biasM: -1 },
    { biasM: 0.2, radiusM: 0.2 },
  ])
    assert.throws(() => ambientOcclusion(invalid), codeOf('render.parameter'))
})

test('cloud shadow diagnostics project along the sun and use the map capture position', () => {
  const sample = {
    place: [0, 0, 0],
    capturedXZ: [0, 0],
    towardSun: [0, 1, 0],
    bottomM: 1500,
    topM: 4000,
    rangeM: 1000,
  } as const
  assert.equal(inspectCloudShadow(sample)?.repeated, false)
  const inclined = { ...sample, towardSun: [0.6, 0.8, 0] } as const
  assert.deepEqual(inspectCloudShadow(inclined), {
    projectedXZ: [1125, 0],
    sampledXZ: [125, 0],
    repeated: true,
  })
  assert.equal(inspectCloudShadow({ ...inclined, capturedXZ: [1000, 0] })?.repeated, false)
  assert.deepEqual(inspectCloudShadow({ ...sample, place: [-510, 0, 499] })?.sampledXZ, [490, 499])
  assert.equal(inspectCloudShadow({ ...sample, place: [0, 4000, 0] }), null)
  assert.throws(
    () => inspectCloudShadow({ ...sample, towardSun: [0, 0, 0] }),
    codeOf('render.cloudShadow'),
  )
  assert.throws(() => inspectCloudShadow({ ...sample, rangeM: 0 }), codeOf('render.cloudShadow'))
})

test('terrain caster layers match the shadow map even when fewer layers would compile', () => {
  const device = createRecordingDevice()
  try {
    const make = (count: number) =>
      compilePlan(
        scene(
          f.terrain({ size: [9, 9], quads: 8 }),
          f.terrainMaterial(f.standardMaterial('soil')),
          f.terrainShadows({ cascades: count }),
          skyLighting(),
        ),
        device.capabilities,
      )
    validateCasterLayers(make(2))
    assert.throws(() => validateCasterLayers(make(1)), codeOf('render.casterLayers'))
    validateCasterLayers(compilePlan(weather, device.capabilities))
  } finally {
    device.dispose()
  }
})

function checkLight(reads: NonNullable<ViewReport['execution']['reads']>) {
  const expected = ['atmosphere.aerial', 'lighting.direct', 'volume.march']
  const through = reads.filter(
    (row) => row.resource === 'cloud.shadowShare' && expected.includes(row.pass),
  )
  assert.deepEqual(through.map((item) => item.pass).sort(), expected)
  for (const row of through) {
    assert.ok(row.valid)
    assert.equal(row.producer, 'cloud.shadow')
    for (const key of ['copy', 'next', 'mix', 'revision'] as const)
      assert.equal(row[key], through[0][key])
  }
  return through[0]
}

for (const compute of [true, false]) {
  test(`lit bounds follow the updated layers, compute ${compute}`, async () => {
    const device = createRecordingDevice({ compute })
    const renderer = createRenderer({ device, modules })
    try {
      const document = scene(f.terrainSlots(), skyLighting({ litBounds: true }), ambientOcclusion())
      const plan = compilePlan(document, device.capabilities)
      const ordinary = compilePlan(weather, device.capabilities)
      for (const id of ['shadow.peaks', 'shadow.farPeaks']) {
        assert.ok(!ordinary.resources.some(({ resource }) => resource.id === id))
        const map = plan.resources.find(({ resource }) => resource.id === id)!
        assert.deepEqual(map.writers, [id + '0', id + '1'])
        assert.equal(map.resource.lifetime.kind, 'persistent')
        assert.ok(map.readers.includes('volume.march'))
        assert.ok(map.readers.includes('shadow.sun'))
      }
      const view = await renderer.view({
        id: 'bounds',
        document,
        world,
        camera,
        size: [160, 90],
        cycleOrder: 'dependency',
        cycleBudget: 6,
      })
      for (const step of [0, 1, 2]) {
        if (step === 2) await view.update({ world: { ...world, revision: 2, instances: [] } })
        view.render({ time: step / 60, delta: step ? 1 / 60 : 0 })
        const report = view.inspect()
        const ran = report.passes.filter((row) => row.state === 'ran').map((row) => row.pass)
        const count = report.metrics['render.shadow.cascades.drawn']
        assert.equal(count > 0, step !== 1)
        for (const prefix of ['shadow.peaks', 'shadow.farPeaks'])
          assert.equal(ran.filter((id) => id.startsWith(prefix)).length, count)
        for (const layer of [0, 1]) {
          const copied = ran.indexOf('shadow.cascade' + layer + '.copy')
          const fine = ran.indexOf('shadow.peaks' + layer)
          const coarse = ran.indexOf('shadow.farPeaks' + layer)
          if (copied < 0) assert.deepEqual([fine, coarse], [-1, -1])
          else assert.ok(copied < fine && fine < coarse && coarse < ran.indexOf('volume.march'))
        }
      }
    } finally {
      renderer.dispose()
      assert.deepEqual(device.live, [])
      device.dispose()
    }
  })

  test(`the visibility regression scene records both probes, compute ${compute}`, async () => {
    const device = createRecordingDevice({ compute })
    const renderer = createRenderer({ device, modules: visibility.modules })
    try {
      const view = await renderer.view({ id: 'visibility', ...visibility, retain: true })
      view.render({ time: 0, delta: 0 })
      for (const id of ['lighting.occlusion', 'test.incident'])
        assert.ok(view.inspect().passes.some((row) => row.pass === id && row.state === 'ran'))
    } finally {
      renderer.dispose()
      assert.deepEqual(device.live, [])
      device.dispose()
    }
  })

  test(`AO changes only ambient lighting, with matching cloud samples across two views, compute ${compute}`, async () => {
    const device = createRecordingDevice({ compute })
    const renderer = createRenderer({ device, modules })
    try {
      const plan = compilePlan(weather, device.capabilities)
      const linked = (id: string) =>
        linkProgram(
          plan.passes.find((row) => row.pass.id === id)!,
          0,
          plan,
          device.language,
        )
      for (const id of ['lighting.direct', 'volume.march'])
        assert.equal(linked(id).modules.filter((item) => item === 'sun.incident').length, 1)
      assert.ok(!linked('lighting.ambient').modules.includes('sun.incident'))
      const ao = plan.resources.find(({ resource }) => resource.id === 'lighting.occlusion')!
      assert.deepEqual(ao.writers, ['lighting.occlusion'])
      assert.deepEqual(ao.readers, ['lighting.ambient'])
      const pass = plan.passes.find((row) => row.pass.id === 'lighting.occlusion')!
      assert.deepEqual(
        pass.reads.map((item) => item.read.resource),
        ['scene.depth', 'gbuffer.normal'],
      )
      const off = compilePlan(scene(f.terrainSlots(), skyLighting()), device.capabilities)
      assert.ok(!off.passes.some(({ pass }) => pass.id === 'lighting.occlusion'))
      const open = (id: string) =>
        renderer.view({
          id,
          document: weather,
          world,
          camera,
          size: [320, 180],
          cycleOrder: 'dependency',
          cycleBudget: 6,
        })
      const a = await open('first')
      const b = await open('second')
      for (let step = 0; step < 16; step++) {
        const input = { time: step / 24, delta: step ? 1 / 24 : 0 }
        if (step === 7) {
          const before = a.inspect().execution
          const begin = device.begin
          device.begin = (n) => ({
            ...begin(n),
            submit() {
              throw fault('frameDropped', [], 'retry sky')
            },
          })
          assert.throws(() => a.render(input), /retry sky/)
          device.begin = begin
          const after = a.inspect().execution
          assert.equal(after.adopted, before.adopted)
          assert.deepEqual(after.reads, before.reads)
          assert.deepEqual(after.completions, before.completions)
        }
        a.render(input)
        const { reads, completions } = a.inspect().execution
        checkLight(reads!)
        const environment = completions!.find((item) => item.id === 'lighting.environment')!
        assert.ok(environment.age >= 0)
        assert.equal(environment.age, input.time - environment.capturedTime)
        for (const id of ['atmosphere.view', 'cloud.dome']) assert.ok(environment.inputRevisions[id] > 0)
        if (step % 2 === 0) {
          b.render({ time: step / 24, delta: step ? 1 / 12 : 0 })
          checkLight(b.inspect().execution.reads!)
        }
        device.clear()
      }
      assert.equal(a.inspect().execution.adopted, 16)
      assert.equal(b.inspect().execution.adopted, 8)
      const drawn = 'render.shadow.cascades.drawn'
      assert.equal(a.inspect().metrics[drawn], 0)
      // When the new footprint lies far outside the view, only the old footprint can dirty it.
      for (const [revision, x] of [
        [2, 90000],
        [3, 0],
      ]) {
        await a.update({
          world: { ...world, revision, instances: [{ ...world.instances[0], position: [x, 0.6, 1] }] },
        })
        a.render({ time: (revision + 14) / 24, delta: 1 / 24 })
        assert.ok(a.inspect().metrics[drawn] > 0)
      }
      await a.show('lighting.occlusion')
      a.render({ time: 18 / 24, delta: 1 / 24 })
      await a.show(null)
      for (const wind of [
        [1, 2],
        [3, 4, 5, 6],
      ]) {
        await assert.rejects(
          a.update({
            world: {
              ...world,
              revision: 4,
              environment: { ...world.environment, 'weather.wind': wind },
            },
          }),
          codeOf('render.inputKind'),
        )
      }
      for (const amount of [-0.1, 1.1])
        await assert.rejects(
          a.update({
            world: {
              ...world,
              revision: 4,
              environment: { ...world.environment, 'weather.cloudCoverage': amount },
            },
          }),
          codeOf('render.inputKind'),
        )
    } finally {
      renderer.dispose()
      assert.deepEqual(device.live, [])
      device.dispose()
    }
  })
}

test('caster changes accept two footprints and reject malformed spheres before drawing', async () => {
  const device = createRecordingDevice()
  let changes = [0, 0, 0, 1, 1, 90000, 0, 0, 1, 1]
  const renderer = createRenderer({
    device,
    modules: [
      sceneHost(),
      f.cloudHost(),
      f.shadowHost({ changes: ['extra.changes'] }),
      { id: 'extra', inputs: { 'extra.changes': () => changes } },
    ],
  })
  try {
    const view = await renderer.view({
      id: 'footprints',
      document: weather,
      world,
      camera,
      size: [320, 180],
    })
    view.render({ time: 0, delta: 0 })
    view.render({ time: 1 / 60, delta: 1 / 60 })
    assert.ok(view.inspect().metrics['render.shadow.cascades.drawn'] > 0)
    for (const invalid of [
      [0, 0, 0, -1, 1],
      [0, 0, 0, 1, 2],
      [0, Infinity, 0, 1, 1],
      [0, 0, 0, Infinity, 0, 0, 0, 0, 2, -1],
      new Array<number>(5),
    ]) {
      changes = invalid
      assert.throws(() => view.render({ time: 2 / 60, delta: 1 / 60 }), codeOf('render.casterChanges'))
      assert.equal(view.inspect().execution.adopted, 2)
    }
  } finally {
    renderer.dispose()
    assert.deepEqual(device.live, [])
    device.dispose()
  }
})

test('sky work completes within its ten-second budget and reports a shortfall at 120 parts/s', async () => {
  const ids = ['cloud.shadow', 'atmosphere.sky', 'cloud.dome', 'lighting.environment']
  const goals = [80, 80, 80, 20]
  const device = createRecordingDevice()
  const renderer = createRenderer({ device, modules })
  try {
    for (const [fps, budget] of [
      [60, 3],
      [30, 5],
      [24, 6],
      [60, 2],
    ]) {
      const view = await renderer.view({
        id: 'cadence' + budget,
        document: weather,
        world,
        camera,
        size: [320, 180],
        cycleOrder: 'dependency',
        cycleBudget: budget,
      })
      const previous = [0, 0, 0, 0]
      const counts = [0, 0, 0, 0]
      const longest = [0, 0, 0, 0]
      let waiting = 0
      let charged = 0
      for (let frame = 0; frame < fps * 11; frame++) {
        view.render({ time: frame / fps, delta: frame === 0 ? 0 : 1 / fps })
        const { cycles, reads } = view.inspect().execution
        checkLight(reads!)
        const cost = cycles.reduce((sum, row) => sum + row.charged, 0)
        assert.ok(cost <= budget)
        if (frame >= fps) charged += cost
        for (const row of cycles) {
          const i = ids.indexOf(row.id)
          if (i < 0) continue
          if (row.reason === 'budget' && frame >= fps) waiting++
          if (!row.parts || row.part !== 0) continue
          if (frame >= fps) {
            counts[i]++
            longest[i] = Math.max(longest[i], frame - previous[i])
          }
          previous[i] = frame
        }
        device.clear()
      }
      view.dispose()
      if (fps * budget >= 138) {
        assert.deepEqual(counts, goals)
        for (const [index, gap] of longest.entries())
          assert.ok(
            gap <= Math.ceil(fps / (index === 3 ? 2 : 8)),
            JSON.stringify({ fps, budget, longest }),
          )
      } else {
        assert.ok(waiting > 0)
        assert.ok(1380 - charged >= 180)
        assert.ok(counts.some((value, index) => value < goals[index]))
      }
    }
  } finally {
    renderer.dispose()
    assert.deepEqual(device.live, [])
    device.dispose()
  }
})

for (const compute of [true, false])
  test(
    'aerial prefixes preserve all slices and read the same shadow pair, compute=' + compute,
    async () => {
      const device = createRecordingDevice({ compute })
      const renderer = createRenderer({ device, modules })
      try {
        const doc = (value?: boolean) =>
          scene(
            f.terrainSlots(),
            skyLighting(value === undefined ? {} : { aerialPrefixes: value }),
            ambientOcclusion(),
          )
        const baseline = compilePlan(doc(), device.capabilities)
        assert.equal(compilePlan(doc(false), device.capabilities).hash, baseline.hash)
        assert(!baseline.resources.some((v) => v.resource.id.startsWith('atmosphere.partial')))
        const document = doc(true)
        const plan = compilePlan(document, device.capabilities)
        for (const id of ['atmosphere.partialLight', 'atmosphere.partialThrough']) {
          const t = plan.resources.find((r) => r.resource.id === id)!
          assert.equal(t.resource.kind, 'texture')
          assert.deepEqual(t.writers, ['atmosphere.aerialPrefixes'])
          assert.deepEqual(t.readers, ['atmosphere.aerial'])
        }
        for (const id of ['atmosphere.aerialPrefixes', 'atmosphere.aerial']) {
          const p = plan.passes.find((v) => v.pass.id === id)!
          const compiled = linkProgram(p, 0, plan, device.language)
          assert(compiled.key)
        }
        const view = await renderer.view({
          id: 'aerial',
          document,
          world,
          camera,
          size: [160, 90],
          cycleOrder: 'dependency',
          cycleBudget: 3,
        })
        for (let frame = 0; frame < 18; frame++) {
          view.render({ time: frame / 60, delta: frame ? 1 / 60 : 0 })
          const r = view.inspect()
          for (const id of ['atmosphere.partialLight', 'atmosphere.partialThrough']) {
            const t = r.resources.find((v) => v.id === id)!
            assert.deepEqual(t.size.slice(0, 2), [32, 224])
            assert.equal(t.estimatedBytes, 32 * 224 * 16)
          }
          const readers = r.execution.reads!.filter(
            (v) =>
              v.resource === 'cloud.shadowShare' &&
              [
                'atmosphere.aerialPrefixes',
                'atmosphere.aerial',
                'volume.march',
                'lighting.direct',
              ].includes(v.pass),
          )
          assert.equal(new Set(readers.map((x) => x.pass)).size, 4)
          for (const v of readers) {
            assert(v.valid && v.producer === 'cloud.shadow')
            const key = (s: typeof v) => [s.copy, s.next, s.mix, s.revision]
            assert.deepEqual(key(v), key(readers[0]))
          }
          device.clear()
        }
      } finally {
        renderer.dispose()
        assert.deepEqual(device.live, [])
        device.dispose()
      }
    },
  )
