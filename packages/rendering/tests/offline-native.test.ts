import assert from 'node:assert/strict'
import { test } from 'node:test'
import { EngineFault } from '../src/engine'
import { render } from '../src/render'
import type { RenderScene } from '../src/host'
import { standardMaterial } from '../src/features'
import { field, point, surface } from '../src/features/material'
import {
  bindHeight,
  captureFrame,
  restoreFrame,
  freezeFrame,
  lightGroups,
  pathTrace,
  pathSamples,
  physicalMaterial,
  prepareTrace,
  readPolicy,
  memoryFilmStore,
  observeCenters,
  type Film,
  type FixedFrame,
} from '../src/offline'
import { nativeExecutor } from '../src/offline/film/node'
import { lightIntervals } from '../src/offline/transport/lights'
import { lower } from '../src/offline/native/emit'

const code = (reason: string) => (e: unknown) =>
  e instanceof EngineFault && e.data.code === 'render.' + reason
const policy = (spp: number, seed = 17) =>
  render.define('light', pathTrace(spp, seed), lightGroups({ sky: 1, lights: 6, emitters: 1 }))
const sky = { horizon: [0.1, 0.2, 0.3], zenith: [2, 3, 4] } as const
function panel(): RenderScene {
  const fieldAt = field.coordinate('x', point.uv())
  const mask = physicalMaterial(
    'grille',
    surface.with(surface.of({ color: [0.3, 0.34, 0.38], metallic: 0.4 }), {
      alpha: field.smooth(fieldAt, 0.2, 0.8),
    }),
    { doubleSided: true },
  )
  return {
    size: [36, 5],
    camera: {
      position: [0, 0, 2.7],
      rotation: [0, 0, 0, 1],
      fov: 0.71,
      near: 0.01,
      aperture: 2,
      iso: 120,
      shutter: 1 / 32,
    },
    document: render.define(
      'show',
      mask,
      standardMaterial('metal', { doubleSided: true }),
      standardMaterial('light', { emissive: true, doubleSided: true }),
    ),
    world: {
      id: 'room',
      revision: 1,
      textures: [],
      environment: {},
      meshes: [
        {
          id: 'plane',
          positions: Float32Array.of(-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0),
          normals: Float32Array.of(0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1),
          indices: Uint32Array.of(0, 1, 2, 0, 2, 3),
          uvs: Float32Array.of(0, 0, 1, 0, 1, 1, 0, 1),
        },
      ],
      surfaces: [
        {
          id: 'sheet',
          program: 'metal',
          baseColor: [0.25, 0.3, 0.5, 1],
          metallic: 0.65,
          roughness: 0.37,
        },
        { id: 'cut', program: 'grille', alphaCutoff: 0.5 },
        { id: 'back', program: 'light', emissive: [50, 25, 12.5], metallic: 0 },
      ],
      instances: [
        { id: 'a', mesh: 'plane', surface: 'sheet', position: [0, 0, -0.1], scale: [-4, 1.6, 1] },
        { id: 'b', mesh: 'plane', surface: 'cut', position: [-0.25, 0, 0.3] },
        { id: 'c', mesh: 'plane', surface: 'back', position: [-0.9, 0.8, 1.2], scale: 0.34 },
        { id: 'd', mesh: 'plane', surface: 'back', position: [0.8, 0.2, 1.1], scale: 0.15 },
      ],
      lights: [
        {
          id: 'key',
          kind: 'directional',
          direction: [0.6, -0.1, -0.5],
          color: [1, 0.94, 0.73],
          angularRadius: 0.03,
          illuminance: 70,
        },
        {
          id: 'rim',
          kind: 'directional',
          direction: [-0.7, 0.1, -0.25],
          color: [0.41, 0.8, 1],
          illuminance: 25,
        },
        { id: 'dark', kind: 'directional', direction: [0, 0, -1], color: [1, 1, 1], illuminance: 0 },
      ],
    },
  }
}

test('proposal weights compose with the sample policy, without changing uniform documents', () => {
  const plan = render.parse(
    render.serialize(
      render.define('more', policy(16), render.override(pathSamples({ spp: 64, seed: 17 }))),
    ),
  )
  const { groups, spp } = readPolicy(plan)
  assert.equal(spp, 64)
  assert.deepEqual(groups, { sky: 1, lights: 6, emitters: 1 })
  assert.equal(readPolicy(pathTrace()).groups, undefined)
  const a = lightIntervals(true, 2, 2000, groups)
  assert.deepEqual([a.skyP, a.lightP, a.emitterP], [1 / 8, 3 / 8, 1 / 16000])
  const b = lightIntervals(true, 2, 2000)
  assert.deepEqual([b.skyP, b.lightP, b.emitterP], [1 / 2003, 1 / 2003, 1 / 2003])
  assert.equal(lightIntervals(false, 0, 2, groups).emitterP, 0.5)
  assert.equal(lightIntervals(false, 0, 0, groups).total, 0)
  assert.throws(() => lightGroups({ lights: 0 }))
  assert.throws(
    () => lightIntervals(true, 1, 2, { sky: 1, lights: 1, emitters: 0 }),
    code('policy.unsupported'),
  )
})

test('native lowering emits only numeric literals and private registers', () => {
  const scene = panel()
  const malicious = 'text */ #include "not-a-header"'
  const graph = scene.document.materials[0].graph!
  const bad = structuredClone(scene.document)
  const step = bad.materials[0].graph!.steps.find((s) => s.params.evaluator === 'smooth@1')!
  assert(graph.steps.length > 0)
  Object.assign(step.params, { operands: [malicious, 1] })
  assert.throws(() => lower(bad, scene.world, { time: 0 }), code('op.unsupported'))
  for (const args of [[1e6], [0.5], [-1]]) {
    const doc = structuredClone(scene.document)
    Object.assign(doc.materials[0].graph!.steps[1], { args })
    assert.throws(() => lower(doc, scene.world, { time: 0 }), code('op.unsupported'))
  }
  const world = { ...scene.world, surfaces: scene.world.surfaces.map((s) => ({ ...s, id: malicious })) }
  assert(!lower(scene.document, world, { time: 0 }).code.includes(malicious))
  assert.throws(() => nativeExecutor({ workers: 0 }), code('device.workers'))
})

function equal(a: Film, b: Film) {
  for (const name of [
    'counts',
    'radiance',
    'emission',
    'direct',
    'indirect',
    'normal',
    'instance',
    'depth',
    'variance',
  ] as const)
    assert.deepEqual(a[name], b[name], name)
}

async function compare(
  executor: ReturnType<typeof nativeExecutor>,
  f: FixedFrame,
  doc: ReturnType<typeof pathTrace>,
) {
  const native = executor.prepare(f, doc),
    portable = prepareTrace(f, doc)
  try {
    const [w, h] = f.size
    const center = await native.center()
    const indices = Uint32Array.from({ length: w * h }, (_, i) => i)
    const samples = native.read(indices, 0, 8)
    assert.equal(samples.paths, indices.length * 8)
    assert(samples.shadow > 0 && samples.rays > samples.paths)
    for (let i = 0; i < w * h; i++) {
      const x = i % w,
        y = Math.floor(i / w)
      const mid = portable.integrator.center(x, y)
      assert.equal(center.instance[i], mid.instance)
      assert(Math.abs(center.depth[i] - mid.depth) < 1e-9)
      for (let s = 0; s < 8; s++) {
        const sample = portable.integrator.sample(x, y, s)
        const expected = [...sample.emission, ...sample.direct, ...sample.indirect]
        for (let c = 0; c < 9; c++) {
          const actual = samples.values[(8 * i + s) * 9 + c]
          assert(
            Math.abs(expected[c] - actual) <= 1e-9 * Math.max(1, expected[c]),
            JSON.stringify({ i, s, c, expected: expected[c], actual }),
          )
        }
      }
    }
    assert.throws(() => native.read(Uint32Array.of(w * h), 0, 1), code('film.range'))
  } finally {
    native.release()
  }
  assert.throws(() => native.read(Uint32Array.of(1), 0, 1), code('job.cancelled'))
}

test('portable and native transport agree at every pixel with mixed lighting, negative scale, holes and lens', async (t) => {
  const engine = nativeExecutor({ workers: 3 })
  t.after(() => engine.close())
  const scene = panel()
  const f = freezeFrame(scene, { time: 0.21, sky })
  const l = freezeFrame(scene, { time: 0.21, sky, lens: { focusM: 2.5, sensorHeightM: 0.024 } })
  const o = freezeFrame(
    {
      ...scene,
      camera: {
        position: [0, 0, 3],
        rotation: [0, 0, 0, 1],
        near: 0.01,
        far: 10,
        projection: 'orthographic',
        height: 2,
      },
    },
    { time: 0.21, sky },
  )
  for (const frame of [f, l, o])
    for (const law of [pathTrace(8, 17), policy(8)]) await compare(engine, frame, law)
  assert.notEqual(prepareTrace(f, policy(8)).key, prepareTrace(f, pathTrace(8, 17)).key)
})

test('native prefixes survive interruption, reject other proposals and keep separate live views', async (t) => {
  const engine = nativeExecutor({ workers: 2 })
  t.after(() => engine.close())
  const f = freezeFrame(panel(), { time: 1, sky })
  const first = engine.prepare(f, policy(5)),
    full = engine.prepare(f, policy(13))
  assert.equal(first.key, full.key)
  assert.equal(full.report.cachedGeometry, true)
  const uniform = engine.prepare(f, pathTrace(13, 17))
  assert.notEqual(uniform.key, full.key)
  const checkpoint = memoryFilmStore()
  const controller = new AbortController()
  const interrupted = first.accumulate({
    checkpoint,
    signal: controller.signal,
    onProgress: () => controller.abort(),
  })
  const prefixes: number[] = []
  let retained: undefined | ((i: number) => Float64Array)
  const ongoing = full.accumulate({
    order: 'reverse',
    onPrefix(n, read) {
      prefixes.push(n)
      assert(read(3).every(Number.isFinite))
      retained = read
    },
  })
  await assert.rejects(full.accumulate(), code('job.busy'))
  await assert.rejects(interrupted, code('job.cancelled'))
  const baseline = await ongoing
  assert.deepEqual(prefixes, [4, 8, 12, 13])
  assert.throws(() => retained!(0), code('film.range'))
  await assert.rejects(uniform.accumulate({ checkpoint, resume: true }), code('resume.key'))
  const partial = await first.accumulate({ checkpoint, resume: true })
  const next = await full.accumulate({ checkpoint, resume: true })
  equal(baseline.film, next.film)
  assert.equal(next.report.paths, 36 * 5 * 8)
  assert.equal(partial.report.paths + 4 * 32 * 5, 36 * 5 * 5)
  for (const p of [first, full, uniform]) p.release()
  engine.close()
  assert.throws(() => engine.prepare(f, policy(1)), code('job.cancelled'))
})

test('a centre observation cannot silently reuse candidate planes with another camera or world', () => {
  const scene = { ...panel(), size: [36, 5] as const }
  const observe = observeCenters(scene)
  const upload = observe.module.operations!['observation.upload']
  const context = { renderSize: scene.size, world: scene.world, camera: scene.camera, writeBuffer() {} }
  type State = Parameters<typeof upload>[0]
  upload(context as unknown as State)
  assert.throws(
    () => upload({ ...context, world: { ...scene.world } } as unknown as State),
    code('frame.world'),
  )
  assert.throws(
    () => upload({ ...context, camera: { ...scene.camera, near: 0.2 } } as unknown as State),
    code('frame.camera'),
  )
})

test('an adjacent camera refines both backends without changing the central observation', async (t) => {
  const base = panel()
  const x = field.coordinate('x', point.uv())
  const metal = physicalMaterial(
    'metal',
    surface.displace(surface.of({ roughness: 0.5 }), field.multiply(x, x), {
      amplitudeM: 0.002,
      datumM: -0.002,
      gain: 0,
    }),
    { doubleSided: true },
  )
  const scene: RenderScene = {
    ...base,
    document: render.define('sheet', metal),
    world: {
      ...base.world,
      instances: [{ id: 'a', mesh: 'plane', surface: 'sheet', position: [0, 0, 0] }],
      surfaces: [{ id: 'sheet', program: 'metal' }],
    },
  }
  const options = {
    time: 1.5,
    heights: [bindHeight('sheet', { bounds: [-0.004, 0], maxEdgeM: 1, curvatureBound: 0.003 })],
  }
  const near = {
    camera: { ...scene.camera, near: 0.1, position: [0, 0, 0.9] as const },
    size: [512, 512] as const,
  }
  const far = { camera: scene.camera, size: scene.size! }
  const primary = freezeFrame(scene, options)
  const group = freezeFrame(scene, { ...options, refinementViews: [near, far] })
  const reverse = restoreFrame(
    captureFrame(freezeFrame(scene, { ...options, refinementViews: [far, near, near] })),
  )
  assert.deepEqual(primary, group)
  assert.deepEqual(reverse, group)
  assert.throws(
    () => freezeFrame(scene, { ...options, refinementViews: [{ ...near, size: [1, 0] }] }),
    code('geometry.view'),
  )
  const policy = pathTrace(4)
  const simple = prepareTrace(primary, policy)
  const together = prepareTrace(group, policy)
  assert.notEqual(simple.key, together.key)
  assert.equal(together.key, prepareTrace(reverse, policy).key)
  assert(together.triangles > simple.triangles)
  const engine = nativeExecutor({ workers: 2 })
  t.after(() => engine.close())
  const a = engine.prepare(group, policy)
  const b = engine.prepare(reverse, policy)
  assert.equal(a.report.triangles, together.triangles)
  assert.equal(b.report.cachedGeometry, true)
  assert.equal(a.key, b.key)
  const previous = engine.prepare(primary, policy)
  assert.notEqual(a.key, previous.key)
  assert.equal(previous.report.triangles, simple.triangles)
  assert.deepEqual(await a.center(), await b.center())
  for (const view of [a, b, previous]) view.release()
})
