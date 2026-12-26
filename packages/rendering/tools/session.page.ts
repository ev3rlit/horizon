/** Draws a scene file and answers questions about it. It runs in a browser page, and for the
 * backend `offline` in Node, where a device without a GPU checks every call. */
import type { Device, Pixels } from '../src/device/types'
import { createRecordingDevice } from '../src/device/recording'
import { createWebGL2Device } from '../src/device/webgl2'
import { createWebGPUDevice } from '../src/device/webgpu'
import type { EngineIssue } from '../src/engine'
import {
  createRenderer,
  inspectRender,
  sceneHost,
  type InspectTopic,
  type RenderScene,
} from '../src/host'
import { explainPlan } from '../src/index'
import { fail } from '../src/ir/fault'

export type SessionBackend = 'webgpu' | 'webgl2' | 'offline'
export type SessionOptions = Readonly<{
  backend: SessionBackend
  size?: readonly [number, number]
  scale?: readonly [number, number]
  /** Frames of 1/60 s to draw before the question is answered. */
  frames: number
  /** Every resource keeps its own storage, so that all can be captured. */
  retain: boolean
}>
export type CaptureSummary = Readonly<{
  id: string
  /** What `id` turned out to be. */
  kind: 'frame' | 'view' | 'resource'
  resource: string
  format: string | null
  width: number
  height: number
  channels: number
  minimum: readonly number[]
  maximum: readonly number[]
  mean: readonly number[]
  /** Values that are NaN or infinite. They are left out of the numbers above. */
  notFinite: number
}>
export type CaptureRequest = Readonly<{ id: string; mip?: number; layer?: number }>
export type Captured = Readonly<{ summary: CaptureSummary; base64: string }>
export type Question =
  | Readonly<{ ask: 'inspect'; topic?: InspectTopic }>
  | Readonly<{ ask: 'explain'; id: string }>
  | (Readonly<{ ask: 'capture' }> & CaptureRequest)
export type Answer = Readonly<{ ok: true; value: unknown }> | Readonly<{ ok: false; error: EngineIssue }>

async function deviceOf(backend: SessionBackend, size: readonly [number, number]): Promise<Device> {
  if (backend === 'offline') return createRecordingDevice()
  const canvas = document.createElement('canvas')
  canvas.width = size[0]
  canvas.height = size[1]
  document.body.replaceChildren(canvas)
  return backend === 'webgpu' ? createWebGPUDevice({ canvas }) : createWebGL2Device({ canvas })
}

function summarize({ width, height, channels, data }: Pixels) {
  const minimum = new Array<number>(channels).fill(Infinity)
  const maximum = new Array<number>(channels).fill(-Infinity)
  const sum = new Array<number>(channels).fill(0)
  const count = new Array<number>(channels).fill(0)
  let notFinite = 0
  data.forEach((value, i) => {
    const c = i % channels
    if (!Number.isFinite(value)) return void notFinite++
    minimum[c] = Math.min(minimum[c], value)
    maximum[c] = Math.max(maximum[c], value)
    sum[c] += value
    count[c]++
  })
  // JSON has no infinity, so a channel without a single number reports 0.
  const known = (values: number[]) => values.map((value, c) => (count[c] ? value : 0))
  const mean = sum.map((value, c) => (count[c] ? value / count[c] : 0))
  return { width, height, channels, minimum: known(minimum), maximum: known(maximum), mean, notFinite }
}
function encode({ data }: Pixels): string {
  // Integers become floats too: a picture is all that is made of these bytes.
  const bytes = new Uint8Array(Float32Array.from(data).buffer)
  let text = ''
  for (let i = 0; i < bytes.length; i += 0x8000)
    text += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(text)
}

/** Compiles and draws a scene, and returns a function that answers questions about it. */
export async function startSession(
  scene: RenderScene,
  options: SessionOptions,
): Promise<(question: Question) => Promise<unknown>> {
  const size = options.size ?? scene.size ?? [1280, 720]
  const device = await deviceOf(options.backend, size)
  const renderer = createRenderer({ device, modules: scene.modules ?? [sceneHost()] })
  const view = await renderer.view({
    id: 'main',
    document: scene.document,
    world: scene.world,
    camera: scene.camera,
    size,
    scale: options.scale ?? scene.scale,
    retain: options.retain,
  })
  let step = 0
  const draw = async (count: number) => {
    for (let i = 0; i < count; i++, step++) {
      const { cut, ...change } = scene.at?.(step) ?? {}
      if (Object.keys(change).length) await view.update(change)
      view.render({ time: step / 60, delta: 1 / 60, ...(cut !== undefined && { cut }) })
      await device.idle()
      // GPU times arrive a little later than the work is done.
      if (options.backend !== 'offline') await new Promise((resolve) => setTimeout(resolve, 2))
    }
  }
  await draw(options.frames)

  async function capture({ id, mip, layer }: CaptureRequest): Promise<Captured> {
    if (options.backend === 'offline')
      fail('noPixels', ['backend'], 'The backend offline draws nothing that could be captured')
    const place = { ...(mip !== undefined && { mip }), ...(layer !== undefined && { layer }) }
    const { plan } = view
    const shown = plan.passes.find(({ pass }) => pass.type === 'present')?.pass
    let kind: CaptureSummary['kind'] = 'resource'
    let resource = id
    if (id === 'frame') {
      if (shown?.type !== 'present') fail('notPresented', ['id'], 'The document presents no image')
      kind = 'frame'
      resource = shown.from
    } else if (!plan.resources.some((item) => item.resource.id === id)) {
      if (!plan.views.some((item) => item.id === id))
        fail('unknownPart', ['id'], `There is no resource or debug view called ${id}`, {
          id,
          resources: plan.resources.map((item) => item.resource.id),
          views: plan.views.map((item) => item.id),
        })
      await view.show(id)
      await draw(2)
      kind = 'view'
      resource = 'debug.color'
    }
    const pixels = await view.capture(resource, place)
    const found = view.plan.resources.find((item) => item.resource.id === resource)!.resource
    if (kind === 'view') {
      await view.show(null)
      await draw(1)
    }
    return {
      summary: {
        id,
        kind,
        resource,
        format: found.kind === 'texture' ? found.format : null,
        ...summarize(pixels),
      },
      base64: encode(pixels),
    }
  }
  return async (question) => {
    switch (question.ask) {
      case 'inspect':
        return question.topic ? inspectRender(view, question.topic) : inspectRender(view)
      case 'explain':
        return explainPlan(view.plan, question.id)
      case 'capture':
        return capture(question)
    }
  }
}

/** The data of an engine fault. A scene file outside of this package may load its own copy of the
 * engine, whose faults are of another class. */
export const faultOf = (error: unknown): EngineIssue | null =>
  error instanceof Error && error.name === 'EngineFault' && 'data' in error
    ? (error.data as EngineIssue)
    : null

/** Runs something and turns a fault into data, because an error loses its fields on its way out
 * of a page. */
export async function answer(run: () => Promise<unknown>): Promise<Answer> {
  try {
    return { ok: true, value: await run() }
  } catch (error) {
    const fault = faultOf(error)
    if (fault) return { ok: false, error: fault }
    throw error
  }
}
