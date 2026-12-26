/** Runs `foundation.scene.ts` in the browser on one backend and returns what it saw. */
import type { Pixels } from '../../src/device/types'
import { createWebGL2Device } from '../../src/device/webgl2'
import { createWebGPUDevice } from '../../src/device/webgpu'
import {
  createRenderer,
  inspectRender,
  sceneHost,
  type RenderView,
  type ViewOptions,
} from '../../src/host'
import {
  cameraAt,
  clearDocument,
  constants,
  document as fieldDocument,
  fieldWorld,
  meterHost,
  otherCamera,
  otherWorld,
} from './foundation.scene'

export type Backend = 'webgpu' | 'webgl2'
/** Floats as base64, because results of a page travel as JSON. */
export type Shot = Readonly<{ width: number; height: number; channels: number; base64: string }>
const pack = ({ width, height, channels, data }: Pixels): Shot => {
  const bytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
  let text = ''
  for (let i = 0; i < bytes.length; i += 0x8000)
    text += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return { width, height, channels, base64: btoa(text) }
}

async function openDevice(backend: Backend, canvas: HTMLCanvasElement) {
  return backend === 'webgpu'
    ? createWebGPUDevice({ canvas, debug: true })
    : createWebGL2Device({ canvas, debug: true })
}
const newCanvas = () => {
  const canvas = document.createElement('canvas')
  document.body.replaceChildren(canvas)
  return canvas
}
const time = (step: number) => ({ time: step / 60, delta: 1 / 60 })
const shift = 2 ** 20
const steps = 30
/** The frame in which the views of the first world are told that their camera jumped. */
const cut = 20

async function run(backend: Backend) {
  const canvas = newCanvas()
  const device = await openDevice(backend, canvas)
  const reasons: string[] = []
  const renderer = createRenderer({
    device,
    modules: [sceneHost(), meterHost],
    recover: async (reason) => {
      reasons.push(reason)
      return openDevice(backend, newCanvas())
    },
  })
  const { size } = constants
  const whole = [size[0] + 320, size[1]] as const
  const left = { x: 0, y: 0, canvas: whole }
  const open = (id: string, change: Partial<ViewOptions> = {}) =>
    renderer.view({
      id,
      document: fieldDocument,
      world: fieldWorld(),
      camera: cameraAt(),
      size,
      place: left,
      ...change,
    })
  const retained = await open('retained', { retain: true })
  const far = await open('far', { world: fieldWorld(0, shift), camera: cameraAt(0, shift) })
  const field = await open('field')
  const other = await open('other', {
    document: clearDocument,
    world: otherWorld(),
    camera: otherCamera,
    size: [320, size[1]],
    place: { x: size[0], y: 0, canvas: whole },
  })
  const all = [retained, far, field, other]
  const move = async (step: number) => {
    const world = fieldWorld(step)
    await retained.update({ world, camera: cameraAt(step) })
    await field.update({ world, camera: cameraAt(step) })
    await far.update({ world: fieldWorld(step, shift), camera: cameraAt(step, shift) })
  }
  const number = async (view: RenderView, id: string) => (await view.capture(id)).data[0]
  const skyOf = async (view: RenderView) => (await view.capture('test.skyShown')).data[0]

  const sky: number[][] = []
  const memory: number[][] = []
  let shown: ImageData | null = null
  for (let step = 0; step < steps; step++) {
    await move(step)
    for (const view of all) view.render({ ...time(step), cut: view !== other && step === cut })
    if (step === steps - 1) {
      // A canvas only holds its image during the task that drew it.
      const copy = new OffscreenCanvas(...whole).getContext('2d')!
      copy.drawImage(canvas, 0, 0)
      shown = copy.getImageData(0, 0, ...whole)
    }
    // This view has no cut, so its sky is never interrupted.
    const seen = await other.capture('test.skyShown')
    const texels = Array.from({ length: 64 * 16 }, (_, i) => seen.data[i * 4 + 3])
    sky.push([Math.min(...texels), Math.max(...texels)])
    memory.push([await number(field, 'test.trail'), await number(field, 'test.wear')])
  }
  const images: Record<string, Shot> = {}
  const shoot = async (name: string, view: RenderView, id: string) =>
    (images[name] = pack(await view.capture(id)))
  await shoot('field', field, 'display.color')
  await shoot('other', other, 'display.color')
  await shoot('far', far, 'display.color')
  await shoot('chain', field, 'test.chain')
  for (const id of [
    'display.color',
    'scene.depth',
    'gbuffer.albedo',
    'gbuffer.normal',
    'gbuffer.motion',
    'scene.color',
    'test.hazeLow',
  ])
    await shoot(`retained ${id}`, retained, id)
  images.canvas = pack({
    ...{ width: whole[0], height: whole[1], channels: 4 },
    data: Float32Array.from(shown!.data, (value) => value / 255),
  })
  const skies: Record<string, number> = { field: await skyOf(field), other: await skyOf(other) }

  // The readback of the meter comes back some frames later as an input.
  let step = steps - 1
  const again = async (view: RenderView, count = 1) => {
    for (let i = 0; i < count; i++) {
      view.render(time(++step))
      await renderer.device.idle()
      await new Promise((resolve) => setTimeout(resolve, 5))
    }
  }
  await again(field, 6)
  const average = await field.capture('test.average')
  const inspection = inspectRender(field)
  const report = { field: inspection, other: inspectRender(other, 'memory') }

  /** The same world on its own renderer, to show that views do not disturb each other. */
  const alone = createRenderer({ device, modules: [sceneHost(), meterHost] })
  const single = await alone.view({
    id: 'other',
    document: clearDocument,
    world: otherWorld(),
    camera: otherCamera,
    size: [320, size[1]],
  })
  for (let i = 0; i < steps; i++) single.render(time(i))
  await shoot('alone', single, 'display.color')
  alone.dispose()

  const settle = async (name: string, view = field) => {
    await again(view, 2)
    await shoot(name, view, 'display.color')
    skies[name] = await skyOf(view)
  }
  const last = steps - 1
  await settle('later')
  field.setLever('test.hazeScale', 0.5)
  await settle('lever')
  field.setLever('test.hazeScale', 1)
  await field.update({ scale: [1, 2] })
  await settle('scaled')
  await field.update({ scale: [1, 1], size: [400, 300], place: undefined })
  await settle('resized')
  const canvasSize = [canvas.width, canvas.height]
  await field.update({ size, place: left })
  for (const id of ['depth', 'normal', 'albedo', 'roughness', 'metallic', 'motion']) {
    await field.show(id)
    // Two frames with the last step, so that the movement is the one between them.
    await field.update({ world: fieldWorld(last - 1), camera: cameraAt(last - 1) })
    await again(field)
    await field.update({ world: fieldWorld(last), camera: cameraAt(last) })
    await again(field)
    await shoot(`view ${id}`, field, 'debug.color')
  }
  await field.show(null)
  await settle('back')

  const before = renderer.device
  if (backend === 'webgl2')
    canvas.getContext('webgl2')!.getExtension('WEBGL_lose_context')!.loseContext()
  else (before as Awaited<ReturnType<typeof createWebGPUDevice>>).gpu.destroy()
  await before.lost
  for (let i = 0; i < 200 && renderer.device === before; i++)
    await new Promise((resolve) => setTimeout(resolve, 10))
  // Plans are compiled again before anything is drawn. The clock waits for them, because the sky
  // depends on the time of the first frame.
  step++
  for (let i = 0; i < 200; i++) {
    try {
      field.render(time(step))
      await field.capture('display.color')
      break
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 10))
    }
  }
  await settle('recovered')
  const replaced = renderer.device !== before
  renderer.dispose()
  const statistics = (renderer.device as Awaited<ReturnType<typeof openDevice>>).statistics
  const live = JSON.parse(JSON.stringify(statistics)) as Record<string, number>
  renderer.device.dispose()
  return {
    images,
    skies,
    sky,
    memory,
    average: Array.from(average.data.slice(0, 2)),
    report,
    canvasSize,
    loss: { reasons, replaced },
    live,
  }
}
export type Foundation = Awaited<ReturnType<typeof run>>
Object.assign(globalThis, { foundation: run })
