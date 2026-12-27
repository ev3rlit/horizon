/** Views that stay open over many frames, and numbers about their pictures, inside of a page. */
import { createWebGL2Device } from '../../src/device/webgl2'
import { createWebGPUDevice } from '../../src/device/webgpu'
import type { Pixels } from '../../src/device/types'
import {
  createRenderer,
  exposureOf,
  sceneHost,
  type Camera,
  type ViewCamera,
  type RenderView,
  type RenderWorld,
} from '../../src/host'
import type { Document } from '../../src/index'

export type Backend = 'webgpu' | 'webgl2'
export type Shot = Readonly<{ width: number; height: number; channels: number; base64: string }>
export type Size = readonly [number, number]
export const pack = ({
  width,
  height,
  channels,
  data,
}: Omit<Pixels, 'data'> & { data: ArrayLike<number> }): Shot => {
  const bytes = new Uint8Array(Float32Array.from(data).buffer)
  let text = ''
  for (let i = 0; i < bytes.length; i += 0x8000)
    text += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return { width, height, channels, base64: btoa(text) }
}

export type Moment = Readonly<{
  camera?: Camera
  world?: RenderWorld
  scale?: Size
  cut?: boolean
}>
export type Take = Readonly<{
  document: Document
  world: RenderWorld
  camera: ViewCamera
  size: Size
  scale?: Size
  frames: number
  at?: (frame: number) => Moment
  /** Frames whose picture is kept. Default: the last. */
  keep?: (frame: number) => boolean
  resource?: string
}>
/** Colours as the resolve averages them, encoded for a display: 0 to 1, three channels. */
export type Picture = Readonly<{ width: number; height: number; data: Float32Array }>

export async function open(backend: Backend) {
  const canvas = document.createElement('canvas')
  document.body.replaceChildren(canvas)
  const device = await (backend === 'webgpu' ? createWebGPUDevice : createWebGL2Device)({ canvas })
  const renderer = createRenderer({ device, modules: [sceneHost()] })
  let count = 0
  const view = (take: Take): Promise<RenderView> =>
    renderer.view({
      id: `view${count++}`,
      document: take.document,
      world: take.world,
      camera: take.camera,
      size: take.size,
      ...(take.scale && { scale: take.scale }),
      retain: true,
    })
  /** Draws a sequence and returns the pictures that it keeps. */
  async function film(take: Take): Promise<Pixels[]> {
    const item = await view(take)
    const found: Pixels[] = []
    for (let i = 0; i < take.frames; i++) {
      const { cut, ...change } = take.at?.(i) ?? {}
      if (Object.keys(change).length) await item.update(change)
      item.render({ time: i / 60, delta: 1 / 60, ...(cut !== undefined && { cut }) })
      if (take.keep ? take.keep(i) : i === take.frames - 1)
        found.push(await item.capture(take.resource ?? 'scene.resolved'))
      else await device.idle()
    }
    item.dispose()
    return found
  }
  return {
    device,
    view,
    film,
    close() {
      renderer.dispose()
      device.dispose()
    },
  }
}

/** The mean of `factor` x `factor` texels in the range that the resolve averages in, which is what
 * infinitely many frames would add up to with a filter of one pixel. */
export function develop(
  { width, height, channels, data }: Pixels,
  factor = 1,
  camera: Parameters<typeof exposureOf>[0] = {},
): Picture {
  const exposure = exposureOf(camera)
  const [w, h] = [width / factor, height / factor]
  const out = new Float32Array(w * h * 3)
  const share = 1 / factor ** 2
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * channels
      const [r, g, b] = [data[i] * exposure, data[i + 1] * exposure, data[i + 2] * exposure]
      const k = share / (1 + Math.max(r, g, b))
      const o = (Math.floor(y / factor) * w + Math.floor(x / factor)) * 3
      out[o] += r * k
      out[o + 1] += g * k
      out[o + 2] += b * k
    }
  for (let i = 0; i < out.length; i++) out[i] = Math.max(0, out[i]) ** (1 / 2.2)
  return { width: w, height: h, data: out }
}
export const shot = ({ width, height, data }: Picture): Shot =>
  pack({ width, height, channels: 3, data })

export type Box = readonly [x: number, y: number, width: number, height: number]
/** Root mean square difference in steps of 1/255, in a part of the picture. */
export function error(a: Picture, b: Picture, box: Box = [0, 0, a.width, a.height]): number {
  let sum = 0
  for (let y = box[1]; y < box[1] + box[3]; y++)
    for (let i = (y * a.width + box[0]) * 3; i < (y * a.width + box[0] + box[2]) * 3; i++)
      sum += (a.data[i] - b.data[i]) ** 2
  return Math.sqrt(sum / (box[2] * box[3] * 3)) * 255
}
/** Mean change from picture to picture, in steps of 1/255. */
export const flicker = (pictures: readonly Picture[], box?: Box): number =>
  pictures.slice(1).reduce((sum, item, i) => sum + error(item, pictures[i], box), 0) /
  (pictures.length - 1)
/** Mean contrast between neighbours, in steps of 1/255: what blur takes away. */
export function detail(a: Picture, box: Box = [0, 0, a.width, a.height]): number {
  let sum = 0
  for (let y = box[1]; y < box[1] + box[3] - 1; y++)
    for (let x = box[0]; x < box[0] + box[2] - 1; x++) {
      const i = (y * a.width + x) * 3 + 1
      sum += (a.data[i] - a.data[i + 3]) ** 2 + (a.data[i] - a.data[i + a.width * 3]) ** 2
    }
  return Math.sqrt(sum / (2 * box[2] * box[3])) * 255
}
/** Turns what a page returned into a picture again. */
export function picture({ width, height, base64 }: Shot): Picture {
  const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))
  return { width, height, data: new Float32Array(bytes.buffer) }
}
