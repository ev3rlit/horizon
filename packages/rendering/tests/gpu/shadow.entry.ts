/** Draws the scenes of the shadow tests in the browser and returns what they show. */
import type { Pixels } from '../../src/device/types'
import { createWebGL2Device } from '../../src/device/webgl2'
import { createWebGPUDevice } from '../../src/device/webgpu'
import { createRenderer, type Camera, type RenderView, type RenderWorld } from '../../src/host'
import type { Document } from '../../src/index'
import { modules } from './shadow.kit'
import { experiments } from './shadow.experiments'

export type Backend = 'webgpu' | 'webgl2'
/** Floats as base64, because results of a page travel as JSON. */
export type Shot = Readonly<{ width: number; height: number; channels: number; base64: string }>
export type Frame = Readonly<{ world: RenderWorld; camera: Camera }>
export type Experiment = Readonly<{
  document: Document
  size?: readonly [number, number]
  frames: number
  /** Values of levers from the start. */
  levers?: Readonly<Record<string, number>>
  at(frame: number): Frame
  /** Resources to take after some frames, as `id` or `id@layer`. */
  take(frame: number): readonly string[]
}>
export type Run = Readonly<{
  /** By `<frame> <resource>`. */
  shots: Readonly<Record<string, Shot>>
  /** Metrics of every frame. */
  metrics: readonly Readonly<Record<string, number>>[]
  /** GPU milliseconds of passes, one record per measured frame. */
  timings: readonly Readonly<Record<string, number | null>>[]
}>

const pack = ({ width, height, channels, data }: Pixels): Shot => {
  const bytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
  let text = ''
  for (let i = 0; i < bytes.length; i += 0x8000)
    text += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return { width, height, channels, base64: btoa(text) }
}

async function run(backend: Backend, name: string): Promise<Run> {
  const experiment = experiments[name]
  const canvas = document.createElement('canvas')
  document.body.replaceChildren(canvas)
  const device =
    backend === 'webgpu'
      ? await createWebGPUDevice({ canvas, debug: true })
      : await createWebGL2Device({ canvas, debug: true })
  const renderer = createRenderer({ device, modules })
  const shots: Record<string, Shot> = {}
  const metrics: Record<string, number>[] = []
  const timings: Record<string, number | null>[] = []
  let view: RenderView | undefined
  for (let frame = 0; frame < experiment.frames; frame++) {
    const change = experiment.at(frame)
    if (view) await view.update(change)
    else
      view = await renderer.view({
        id: 'main',
        document: experiment.document,
        size: experiment.size ?? [640, 360],
        retain: true,
        ...change,
      })
    if (!frame)
      for (const [lever, value] of Object.entries(experiment.levers ?? {})) view.setLever(lever, value)
    view.render({ time: frame / 60, delta: 1 / 60 })
    const report = view.inspect()
    metrics.push({ ...report.metrics })
    timings.push(
      Object.fromEntries(report.timing?.passes.map((item) => [item.label, item.milliseconds]) ?? []),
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
  // The canvas is ours, and a browser keeps no more than 16 contexts.
  if (backend === 'webgl2')
    canvas.getContext('webgl2')?.getExtension('WEBGL_lose_context')?.loseContext()
  return { shots, metrics, timings }
}
export type Scope = { shadows: typeof run }
;(globalThis as unknown as Scope).shadows = run
