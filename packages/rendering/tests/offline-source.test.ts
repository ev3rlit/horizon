import assert from 'node:assert/strict'
import { test } from 'node:test'
import { EngineFault } from '../src/engine'
import { render } from '../src/render'
import { standardMaterial } from '../src/features'
import type { RenderScene } from '../src/host'
import {
  captureFrame,
  restoreFrame,
  freezeFrame,
  prepareTrace,
  output,
  realtime,
  pathTrace,
  readPolicy,
  pathSamples,
  rayVisibility,
  memoryFilmStore,
  deliver,
} from '../src/offline'

const code = (reason: string) => (e: unknown) =>
  e instanceof EngineFault && e.data.code === 'render.' + reason
function plate(): RenderScene {
  return {
    camera: { position: [0, 0, 3], rotation: [0, 0, 0, 1], near: 0.01, fov: 0.9 },
    size: [33, 5],
    document: render.define('test.plate', standardMaterial('paint'), standardMaterial('lining')),
    world: {
      id: 'original',
      revision: 0,
      environment: { gain: 0.25 },
      lights: [],
      textures: [],
      meshes: [
        {
          id: 'plate',
          positions: Float32Array.of(-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0),
          normals: Float32Array.of(0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1),
          indices: Uint32Array.of(0, 1, 2, 0, 2, 3),
        },
      ],
      surfaces: [
        { id: 'steel', program: 'paint', baseColor: [0.18, 0.18, 0.18, 1], roughness: 1, metallic: 0 },
      ],
      instances: [{ id: 'front', mesh: 'plate', surface: 'steel', position: [0, 0, 0] }],
    },
  }
}
const request = { time: 7.68, sky: { horizon: [1, 1, 1], zenith: [2, 4, 6] } } as const
test('a discrete source is sampled once, snapshots and previews own their bytes', async () => {
  const scene = plate()
  let calls = 0
  const at = (i: number) => {
    calls++
    assert.equal(i, 184)
    return { world: scene.world }
  }
  assert.throws(() => freezeFrame({ ...scene, at }, request), code('frame.input'))
  const frame = freezeFrame({ ...scene, at }, { ...request, frame: 184 })
  const exportable = captureFrame(frame)
  const restored = restoreFrame(exportable)
  assert.deepEqual(restored, frame)
  scene.world.meshes[0].positions.fill(99)
  exportable.scene.world.meshes[0].positions.fill(55)
  const preview = await output(frame, realtime())
  preview.scene.world.meshes[0].positions.fill(66)
  assert.equal(captureFrame(frame).scene.world.meshes[0].positions[0], -1)
  assert.equal(preview.time, 7.68)
  assert.equal(prepareTrace(restored, pathTrace()).integrator.center(16, 2).depth, 3)
  assert.equal(calls, 1)
  assert.notEqual(restoreFrame(exportable).sourceKey, frame.sourceKey)
  assert.throws(() => captureFrame({ ...frame }), code('frame.unknown'))
  assert.throws(
    () => restoreFrame({ ...exportable, schema: 'render.frame.99' } as unknown as typeof exportable),
    code('frame.version'),
  )
})
test('world names, independent registrations and display settings do not affect the sample prefix', async () => {
  const scene = plate(),
    f = freezeFrame(scene, request)
  const another = freezeFrame(
    {
      ...scene,
      document: render.define('other', ...[...scene.document.materials].reverse()),
      world: { ...scene.world, id: 'other', revision: 42 },
      camera: { ...scene.camera, iso: 240 },
    },
    request,
  )
  assert.deepEqual(f, another)
  const moved = freezeFrame({ ...scene, camera: { ...scene.camera, position: [0, 0, 4] } }, request)
  const later = freezeFrame(scene, { ...request, time: 8 })
  const edited = freezeFrame(scene, { ...request, inputs: { gain: 0 } })
  for (const v of [moved, later, edited]) {
    assert.equal(v.sourceKey, f.sourceKey)
    assert.notEqual(v.viewKey, f.viewKey)
  }
  const [left, right] = await Promise.all([output(f, pathTrace(2)), output(another, pathTrace(2))])
  assert.equal(left.film.key, right.film.key)
  assert.deepEqual(left.film.radiance, right.film.radiance)
  assert.notEqual(left.deliveryKey, right.deliveryKey)
  assert.notEqual(prepareTrace(f, pathTrace(2, 99)).key, left.film.key)
  assert.notEqual(
    prepareTrace(freezeFrame(scene, { ...request, sky: undefined }), pathTrace()).key,
    left.film.key,
  )
  const lens = { focusM: 3, sensorHeightM: 0.024 }
  const aperture = (aperture: number) =>
    freezeFrame({ ...scene, camera: { ...scene.camera, aperture } }, { ...request, lens })
  assert.notEqual(aperture(2).viewKey, aperture(4).viewKey)
  assert.equal(aperture(2).sourceKey, aperture(4).sourceKey)
})
test('overriding one role resumes 16 to 64 real paths per pixel, independent of schedule or display', async () => {
  const frame = freezeFrame(plate(), request)
  const policy = pathTrace(16)
  const more = render.parse(
    render.serialize(
      render.define('changed', policy, render.override(pathSamples({ spp: 64, seed: 1306 }))),
    ),
  )
  assert.deepEqual(readPolicy(more), { spp: 64, seed: 1306, maxBounces: 8 })
  const checkpoint = memoryFilmStore()
  const first = await output(frame, policy, { checkpoint })
  const [resumed, all] = await Promise.all([
    output(frame, more, { checkpoint, resume: true, order: 'reverse' }),
    output(frame, more),
  ])
  assert.equal(first.film.key, all.film.key)
  assert.equal(resumed.film.paths, 33 * 5 * 48)
  assert.ok(all.film.radiance.some((v) => v > 0))
  for (const k of [
    'radiance',
    'direct',
    'indirect',
    'emission',
    'counts',
    'variance',
    'instance',
    'depth',
    'normal',
  ] as const)
    assert.deepEqual(new Uint8Array(resumed.film[k].buffer), new Uint8Array(all.film[k].buffer), k)
  const reopened = await output(frame, more, { checkpoint, resume: true, exposure: 1 })
  assert.equal(reopened.film.paths, 0)
  assert.deepEqual(reopened.rgb, deliver(all.film, 1).rgb)
  assert.notEqual(reopened.deliveryKey, all.deliveryKey)
  await assert.rejects(output(frame, pathTrace(64, 9), { checkpoint, resume: true }), code('resume.key'))
})
test('texture contents invalidate the prefix even with the same world and asset IDs', async () => {
  const input = plate()
  const pixels = Uint8Array.of(42, 100, 241, 255)
  const scene = {
    ...input,
    world: {
      ...input.world,
      surfaces: [{ ...input.world.surfaces[0], textures: { baseColor: 'paint' } }],
      textures: [{ id: 'paint', width: 1, height: 1, encoding: 'color' as const, pixels }],
    },
  }
  const original = freezeFrame(scene, request)
  const checkpoint = memoryFilmStore()
  const before = await output(original, pathTrace(16), { checkpoint })
  pixels[0] = 184
  const changed = freezeFrame(scene, request)
  assert.notEqual(changed.sourceKey, original.sourceKey)
  await assert.rejects(output(changed, pathTrace(64), { checkpoint, resume: true }), code('resume.key'))
  pixels[0] = 42
  const restored = await output(freezeFrame(scene, request), pathTrace(16), { checkpoint, resume: true })
  assert.equal(restored.film.paths, 0)
  assert.deepEqual(restored.film.radiance, before.film.radiance)
  assert.throws(
    () => freezeFrame({ ...scene, world: { ...scene.world, textures: [] } }, request),
    code('asset.missing'),
  )
})
test('unsupported policies and broken frame dependencies fail before sampling', async () => {
  const scene = plate(),
    policy = pathTrace(),
    frame = freezeFrame(scene, request)
  assert.throws(
    () => readPolicy(render.define('changed', policy, render.remove('output.samples', 'feature'))),
    code('policy.missing'),
  )
  assert.throws(
    () =>
      readPolicy(
        render.define('changed', policy, render.override(rayVisibility({ includeOffscreen: false }))),
      ),
    code('policy.unsupported'),
  )
  assert.throws(
    () => readPolicy({ ...policy, features: policy.features.map((v) => ({ ...v, version: 99 })) }),
    code('policy.unknown'),
  )
  assert.throws(() => freezeFrame(scene, { ...request, time: NaN }), code('frame.time'))
  assert.throws(
    () => freezeFrame({ ...scene, world: { ...scene.world, meshes: [] } }, request),
    code('asset.missing'),
  )
  assert.throws(
    () =>
      freezeFrame(
        {
          ...scene,
          world: { ...scene.world, instances: [...scene.world.instances, ...scene.world.instances] },
        },
        request,
      ),
    code('frame.duplicate'),
  )
  assert.throws(
    () => freezeFrame(scene, { ...request, inputs: { gain: Infinity } }),
    code('frame.input'),
  )
  assert.throws(
    () => freezeFrame(scene, { ...request, inputs: { 'time.seconds': 0 } }),
    code('frame.input'),
  )
  assert.throws(
    () => freezeFrame({ ...scene, camera: { ...scene.camera, near: 0 } }, request),
    code('frame.camera'),
  )
  await assert.rejects(output(frame, policy, { authorize: () => false }), code('job.cancelled'))
})

test('inactive library entries and explicit projection defaults leave the observation unchanged', () => {
  const scene = plate()
  const original = freezeFrame(scene, { time: 0 })
  const camera = { ...scene.camera, fov: 0.9, projection: 'perspective' as const }
  const withDefaults = freezeFrame(
    {
      ...scene,
      camera,
      scale: [1, 1],
      document: render.define('display', standardMaterial('paint')),
      world: {
        ...scene.world,
        meshes: [...scene.world.meshes, { ...scene.world.meshes[0], id: 'unplaced' }],
        textures: [{ id: 'unused', width: 1, height: 1, encoding: 'color', pixels: new Uint8Array(4) }],
      },
    },
    { time: 0, sky: { horizon: [0, 0, 0], zenith: [0, 0, 0] } },
  )
  assert.deepEqual(original, withDefaults)
  assert.equal(captureFrame(withDefaults).scene.world.meshes.length, 2)
  assert.equal(captureFrame(original).scene.document.materials.length, 2)
  const a = prepareTrace(original, pathTrace(1))
  const b = prepareTrace(withDefaults, pathTrace(16))
  assert.equal(a.key, b.key)
  assert.deepEqual(a.cut, b.cut)
  scene.world.meshes[0].positions[0] += 0.01
  const changed = prepareTrace(freezeFrame(scene, { time: 0 }), pathTrace(1))
  assert.equal(a.triangles, changed.triangles)
  assert.notEqual(a.cut.signature, changed.cut.signature)
  assert.notEqual(a.key, changed.key)
})
