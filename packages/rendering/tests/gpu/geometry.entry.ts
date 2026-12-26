/** Draws the worlds of the geometry tests in the browser and compares pictures there. */
import { createWebGL2Device } from '../../src/device/webgl2'
import { createWebGPUDevice } from '../../src/device/webgpu'
import type { Pixels } from '../../src/device/types'
import {
  axisRotation,
  createRenderer,
  sceneHost,
  type Camera,
  type RenderView,
  type RenderWorld,
} from '../../src/host'
import type { Document } from '../../src/index'
import { drawn, eye, onHost, rockField, swaying, unculled } from './geometry.world'

export type Backend = 'webgpu' | 'webgl2'
export type Shot = Readonly<{ width: number; height: number; channels: number; base64: string }>
const pack = ({ width, height, channels, data }: Pixels): Shot => {
  const floats = Float32Array.from(data)
  const bytes = new Uint8Array(floats.buffer)
  let text = ''
  for (let i = 0; i < bytes.length; i += 0x8000)
    text += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return { width, height, channels, base64: btoa(text) }
}
const open = async (backend: Backend) => {
  const canvas = document.createElement('canvas')
  document.body.replaceChildren(canvas)
  const device = await (backend === 'webgpu' ? createWebGPUDevice : createWebGL2Device)({
    canvas,
    debug: true,
  })
  const renderer = createRenderer({ device, modules: [sceneHost()] })
  return {
    device,
    view: (
      id: string,
      given: Document,
      world: RenderWorld,
      camera: Camera,
      size: readonly [number, number] = [640, 360],
    ) => renderer.view({ id, document: given, world, camera, size, retain: true }),
    close() {
      renderer.dispose()
      device.dispose()
    },
  }
}
const words = async (view: RenderView, id: string, count = Infinity) =>
  Array.from((await view.capture(id)).data.slice(0, count))
/** How many texels differ in any channel, and by how much at most. */
const compare = (a: Pixels, b: Pixels) => {
  let texels = 0
  let largest = 0
  for (let i = 0; i < a.data.length; i += a.channels) {
    let gap = 0
    for (let c = 0; c < a.channels; c++) gap = Math.max(gap, Math.abs(a.data[i + c] - b.data[i + c]))
    if (gap > 0 || Number.isNaN(gap)) texels++
    largest = Math.max(largest, gap)
  }
  return { texels, largest }
}

/** A walk with every movement that makes last frame a bad guide to this one. */
const path = (step: number): { camera: Camera; cut: boolean } => {
  // Slow, then turning by 20 degrees a frame, then dashing sideways past walls at 240 m/s.
  const turn = step < 6 ? step * 0.01 : step < 12 ? 0.06 + (step - 6) * 0.35 : 2.1
  const dash = step < 12 ? 0 : step < 18 ? (step - 12) * 4 : 20
  // Two jumps: one that the caller announces and one that nobody does.
  const jump = step >= 21 ? [-22, 2, -30] : step >= 18 ? [30, 6, 10] : [dash, 2.2, 45 - step * 0.2]
  const at = [jump[0], jump[1], jump[2]] as const
  const look = [at[0] + Math.sin(turn) * 10, at[1] - 1, at[2] - Math.cos(turn) * 10] as const
  return { camera: eye(at, look), cut: step === 18 }
}
/** Rocks that fly through the picture, faster than their own size per frame. */
const moved = (world: RenderWorld, step: number): RenderWorld => ({
  ...world,
  revision: step + 1,
  instances: world.instances.map((item, i) =>
    item.mesh !== 'wall' && item.mesh !== 'ground' && i % 40 === 0
      ? {
          ...item,
          position: [item.position[0] + step * 1.7, item.position[1] + 1, item.position[2] - step],
          rotation: axisRotation([0, 1, 0], step * 0.5 + i),
        }
      : item,
  ),
})
const steps = 24

/** Compares every way to cull with no culling at all, frame by frame. */
async function culling(backend: Backend, count: number) {
  const { view, close } = await open(backend)
  const world = rockField(count)
  // Coarse levels and slow fades, so that many transitions are under way.
  const look = { pixelError: 2, transition: 0.1, minimumPixels: 2 }
  const documents: Record<string, Document> = {
    everything: unculled(drawn({ ...look, occlusion: false })),
    frustum: drawn({ ...look, occlusion: false }),
    ...(backend === 'webgpu' && {
      occlusion: drawn(look),
      prepass: drawn({ ...look, prepass: true }),
      host: onHost(drawn(look)),
    }),
  }
  const views: Record<string, RenderView> = {}
  for (const [name, given] of Object.entries(documents))
    views[name] = await view(name, swaying(given), world, path(0).camera)
  const frames: Record<
    string,
    {
      color: ReturnType<typeof compare>
      depth: ReturnType<typeof compare>
      motion: ReturnType<typeof compare>
    }
  >[] = []
  const counters: Record<string, number[]>[] = []
  for (let step = 0; step < steps; step++) {
    const { camera, cut } = path(step)
    const now = moved(world, step)
    for (const item of Object.values(views)) {
      await item.update({ world: now, camera })
      item.render({ time: step / 60, delta: 1 / 60, cut })
    }
    const shot = async (name: string) => ({
      color: await views[name].capture('display.color'),
      depth: await views[name].capture('scene.depth'),
      motion: await views[name].capture('gbuffer.motion'),
    })
    const wanted = await shot('everything')
    const result: (typeof frames)[number] = {}
    const numbers: Record<string, number[]> = {}
    for (const name of Object.keys(views)) {
      numbers[name] = await words(views[name], 'geometry.counters')
      if (name === 'everything') continue
      const found = await shot(name)
      result[name] = {
        color: compare(wanted.color, found.color),
        depth: compare(wanted.depth, found.depth),
        motion: compare(wanted.motion, found.motion),
      }
    }
    frames.push(result)
    counters.push(numbers)
  }
  const images: Record<string, Shot> = {}
  for (const name of Object.keys(views)) images[name] = pack(await views[name].capture('display.color'))
  close()
  return { frames, counters, images }
}

/** Compares the lists that compute passes and the host make. */
async function lists(count: number) {
  const { view, close } = await open('webgpu')
  const world = rockField(count)
  const look = {
    ...{ occlusion: false, pixelError: 1.5, transition: 0.1 },
    ...{ minimumPixels: 1.5, impostorPixels: 6, maximumDistance: 150 },
  }
  const pair = [
    await view('compute', drawn(look), world, path(0).camera),
    await view('host', onHost(drawn(look)), world, path(0).camera),
  ]
  const result: Record<string, number>[] = []
  for (let step = 0; step < steps; step += 1) {
    const { camera, cut } = path(step)
    const now = moved(world, step)
    for (const item of pair) {
      await item.update({ world: now, camera })
      item.render({ time: step / 60, delta: 1 / 60, cut })
    }
    const unequal: Record<string, number> = {}
    const both = async (id: string, length?: number) => {
      const [a, b] = await Promise.all(pair.map((item) => words(item, id, length)))
      unequal[id] = a.reduce((sum, value, i) => sum + (value === b[i] ? 0 : 1), 0)
      return a
    }
    await both('geometry.lod', world.instances.length)
    const draws = await both('geometry.seen.draws')
    await both('geometry.seen.ranges')
    const length = draws.reduce((sum, value, i) => sum + (i % 5 === 1 ? value : 0), 0)
    await both('geometry.seen.visible', length)
    const [, impostors] = await both('geometry.impostors.draws')
    await both('geometry.impostors.visible', impostors)
    const [alive, , , , , , fading] = await both('geometry.counters')
    result.push({ ...unequal, length, impostors, alive, fading })
  }
  close()
  return result
}

/** The same field with meshes only and with impostors, and all debug views. */
async function pictures(backend: Backend) {
  const { view, close } = await open(backend)
  const world = rockField(6000)
  const camera = eye([4, 9, 44], [0, 0, 8], { fov: 0.7 })
  const images: Record<string, Shot> = {}
  const look = { transition: 0.2 }
  for (const [name, options] of Object.entries({
    meshes: look,
    impostors: { ...look, impostorPixels: 60 },
    onlyImpostors: { ...look, impostorPixels: 512 },
  })) {
    const item = await view(name, drawn(options), world, camera, [960, 540])
    for (let i = 0; i < 4; i++) item.render({ time: i / 60, delta: 1 / 60 })
    for (const id of ['display.color', 'scene.depth', 'gbuffer.normal'])
      images[`${name} ${id}`] = pack(await item.capture(id))
    if (name !== 'impostors') continue
    images.atlas = pack(await item.capture('geometry.impostorAlbedo'))
    // A step back starts transitions, so that the views have some to show.
    await item.update({ camera: eye([4, 11, 54], [0, 0, 8], { fov: 0.7 }) })
    for (const id of ['lod', 'instances', 'culling', ...(backend === 'webgpu' ? ['occluders'] : [])]) {
      await item.show(id)
      item.render({ time: 5 / 60, delta: 1 / 60 })
      images[`view ${id}`] = pack(await item.capture('debug.color'))
    }
  }
  close()
  return images
}
const run = { culling, lists, pictures }
export type Runs = typeof run
Object.assign(globalThis, { geometry: run })
