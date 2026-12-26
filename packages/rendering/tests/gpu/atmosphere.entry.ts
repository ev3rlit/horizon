/** Draws the experiments of the sky, cloud and fog tests in the browser and returns what they show. */
import type { Pixels } from '../../src/device/types'
import { createWebGL2Device } from '../../src/device/webgl2'
import { createWebGPUDevice } from '../../src/device/webgpu'
import {
  createRenderer,
  type Camera,
  type HostModule,
  type RenderView,
  type RenderWorld,
} from '../../src/host'
import type { Document } from '../../src/index'
import { experiments, type Settings } from './atmosphere.experiments'

export type Backend = 'webgpu' | 'webgl2'
/** Floats as base64, because results of a page travel as JSON. */
export type Shot = Readonly<{ width: number; height: number; channels: number; base64: string }>
export type Experiment = Readonly<{
  document: Document
  modules: readonly HostModule[]
  size: readonly [number, number]
  frames: number
  /** View time of a frame, s. Default: 60 frames per second. */
  time?(frame: number): number
  at(frame: number): Readonly<{ world: RenderWorld; camera: Camera; cut?: boolean }>
  /** Resources to take after a frame, as `id` or `id@layer`. */
  take(frame: number): readonly string[]
}>
export type Run = Readonly<{
  /** By `<frame> <resource>`. */
  shots: Readonly<Record<string, Shot>>
  /** GPU milliseconds of passes, one record per measured frame. */
  timings: readonly Readonly<Record<string, number | null>>[]
}>

const pack = ({ width, height, channels, data }: Pixels): Shot => {
  const bytes = new Uint8Array(Float32Array.from(data).buffer)
  let text = ''
  for (let i = 0; i < bytes.length; i += 0x8000)
    text += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return { width, height, channels, base64: btoa(text) }
}

async function run(backend: Backend, name: string, settings: Settings): Promise<Run> {
  const experiment = experiments[name](settings)
  const canvas = document.createElement('canvas')
  document.body.replaceChildren(canvas)
  const device =
    backend === 'webgpu'
      ? await createWebGPUDevice({ canvas, debug: true })
      : await createWebGL2Device({ canvas, debug: true })
  const renderer = createRenderer({ device, modules: experiment.modules })
  const shots: Record<string, Shot> = {}
  const timings: Record<string, number | null>[] = []
  let view: RenderView | undefined
  for (let frame = 0; frame < experiment.frames; frame++) {
    const { cut, ...change } = experiment.at(frame)
    if (view) await view.update(change)
    else
      view = await renderer.view({
        id: 'main',
        document: experiment.document,
        size: experiment.size,
        retain: true,
        ...change,
      })
    const time = experiment.time?.(frame) ?? frame / 60
    view.render({ time, delta: 1 / 60, ...(cut !== undefined && { cut }) })
    timings.push(
      Object.fromEntries(
        view.inspect().timing?.passes.map((item) => [item.label, item.milliseconds]) ?? [],
      ),
    )
    for (const id of experiment.take(frame)) {
      const [resource, layer] = id.split('@')
      const pixels = await view.capture(resource, layer === undefined ? {} : { layer: Number(layer) })
      shots[`${frame} ${id}`] = pack(pixels)
    }
    await device.idle()
    await new Promise((resolve) => setTimeout(resolve, 2))
  }
  renderer.dispose()
  device.dispose()
  return { shots, timings }
}
export type Scope = { sky: typeof run }
;(globalThis as unknown as Scope).sky = run
