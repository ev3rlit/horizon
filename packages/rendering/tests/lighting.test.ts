import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createRecordingDevice, type RecordingOptions } from '../src/device/recording'
import {
  autoExposure,
  bloom,
  colorGrading,
  imageBasedLighting,
  probeHost,
  reflectionProbes,
  standardMaterial,
  toneMapping,
} from '../src/features'
import {
  createRenderer,
  sceneHost,
  type Camera,
  type ReflectionProbe,
  type RenderWorld,
  type Vec3,
} from '../src/host'
import { remove, render } from '../src/index'
import { roomWorld, walls } from './gpu/lighting-room.world'
import { lit, testSky } from './gpu/lighting.world'

const glowing = standardMaterial('glowing', { emissive: true })
const eye: Vec3 = [0, 1.5, 0]
const camera: Camera = { position: eye, rotation: [0, 0, 0, 1], fov: 1, near: 0.1 }
const white = {
  ...{ id: 'white', program: 'glowing', roughness: 1, metallic: 0 },
  baseColor: [0.5, 0.5, 0.5, 1],
} as const
const probe = (id: string, x: number, size = 4): ReflectionProbe => ({
  id,
  position: [x, 1, 0],
  minimum: [x - size, 0, -size],
  maximum: [x + size, 4, size],
})
const room = roomWorld([white], walls(['white', 'white', 'white']))

/** Runs a document without a GPU. The function draws a frame and tells which passes it ran. */
async function start(
  document: ReturnType<typeof lit>,
  world: RenderWorld = room,
  recording: RecordingOptions = {},
) {
  const device = createRecordingDevice(recording)
  const renderer = createRenderer({ device, modules: [sceneHost(), probeHost()] })
  const view = await renderer.view({ id: 'main', document, world, camera, size: [320, 180] })
  let frame = 0
  const step = async (change: Partial<{ world: RenderWorld; camera: Camera }> = {}) => {
    if (Object.keys(change).length) await view.update(change)
    view.render({ time: frame / 60, delta: 1 / 60 })
    frame++
    return view.inspect().metrics['render.probes.faces'] ?? 0
  }
  return { step, view, device, renderer }
}
/** Faces of probes that each of some frames draws. */
const facesOf = async (step: () => Promise<number>, frames: number) => {
  const found: number[] = []
  for (let i = 0; i < frames; i++) found.push(await step())
  return found
}

test('the whole chain runs with and without compute shaders', async () => {
  const document = render.define(
    'chain',
    lit(
      'lit',
      ...[testSky, glowing, reflectionProbes(), imageBasedLighting({ rate: 10 })],
      ...[autoExposure(), bloom(), colorGrading({ contrast: 1.1 }), toneMapping({ table: 33 })],
    ),
    remove('toneMapping.simple', 'feature'),
  )
  const { capabilities } = createRecordingDevice()
  const without: RecordingOptions = { capabilities: { ...capabilities, supports: [] }, language: 'glsl' }
  const own = ['probes', 'lighting', 'lighting.sky', 'lighting.skyBlurred', 'bloom', 'exposure', 'stops']
  for (const recording of [{}, without]) {
    const { step, view } = await start(document, room, recording)
    for (let i = 0; i < 4; i++) await step()
    for (const id of own) {
      await view.show(id)
      await step()
    }
  }
})

test('probe capture shares one instance buffer between transforms and surface lookup', async () => {
  const document = lit('probe', testSky, glowing, reflectionProbes({ faces: 6, bounces: 1 }))
  for (const compute of [true, false]) {
    const { step, view, device, renderer } = await start(document, room, { compute })
    try {
      assert.equal(await step(), 6)
      const faces = device.commands.filter(
        (c) => c.kind === 'raster' && c.label.startsWith('probes.face'),
      )
      assert.equal(faces.length, 6)
      for (const face of faces) {
        assert.ok(face.kind === 'raster' && face.batches.length)
        for (const batch of face.batches) {
          const instances = batch.bindings.filter(
            (b) => b.kind === 'buffer' && b.buffer.startsWith('scene.instances#'),
          )
          assert.equal(instances.length, 1, face.label)
        }
      }
    } finally {
      view.dispose()
      renderer.dispose()
      assert.deepEqual(device.live, [])
      device.dispose()
    }
  }
})

test('a probe is captured a sixth at a time, once per bounce, and then rests', async () => {
  const document = lit('probe', testSky, glowing, reflectionProbes({ faces: 2, bounces: 2 }))
  const { step } = await start(document)
  assert.deepEqual(await facesOf(step, 9), [2, 2, 2, 2, 2, 2, 0, 0, 0])
  // Something that moves in reach makes it look again.
  const [first, ...rest] = room.instances
  const moved = { ...first, position: [-4.5, 2, 0] as Vec3 }
  assert.equal(await step({ world: { ...room, revision: 2, instances: [moved, ...rest] } }), 2)
  assert.deepEqual(await facesOf(step, 7), [2, 2, 2, 2, 2, 0, 0])
  // So does a new lamp.
  const lamp = {
    kind: 'point',
    id: 'lamp',
    position: eye,
    color: [1, 1, 1],
    candela: 9,
    range: 9,
  } as const
  assert.equal(
    await step({ world: { ...room, revision: 3, instances: [moved, ...rest], lights: [lamp] } }),
    2,
  )
})

test('more probes than fit: the nearest ones are kept', async () => {
  const document = lit(
    'probe',
    ...[testSky, glowing, reflectionProbes({ count: 1, faces: 6, bounces: 1 })],
  )
  const world = { ...room, probes: [probe('near', 1), probe('far', 50)] }
  const { step } = await start(document, world)
  assert.deepEqual(await facesOf(step, 3), [6, 0, 0])
  // The other one takes the place when the camera goes there.
  assert.equal(await step({ camera: { ...camera, position: [48, 1.5, 0] } }), 6)
  assert.equal(await step(), 0)
  // Without any there is nothing to do.
  assert.equal(await step({ world: { ...world, revision: 2, probes: [] } }), 0)
})

test('probes can be captured without end', async () => {
  const document = lit(
    'probe',
    ...[testSky, glowing, reflectionProbes({ faces: 3, bounces: 1, always: true })],
  )
  const { step } = await start(document)
  assert.deepEqual(await facesOf(step, 6), [3, 3, 3, 3, 3, 3])
})
