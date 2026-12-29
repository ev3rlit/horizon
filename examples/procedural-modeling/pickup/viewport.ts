import { render } from '../../../packages/rendering/src'
import { createWebGPUDevice } from '../../../packages/rendering/src/device/webgpu'
import { createWebGL2Device } from '../../../packages/rendering/src/device/webgl2'
import type { Camera, RenderView } from '../../../packages/rendering/src/host'
import { allocations, editStamp } from '../rally/observation'
import { photoRenderer } from '../rally/photography'
import { environmentResponse, type Environment } from '../rally/environment'
import { stage, type Exhibit } from './studio'

export type Api = 'webgl2' | 'webgpu'
export type Size = readonly [number, number]
export async function connect(canvas: HTMLCanvasElement, api: Api) {
  const dev =
    api === 'webgpu' ? await createWebGPUDevice({ canvas }) : await createWebGL2Device({ canvas })
  const adapter = () => {
    if (dev.language === 'wgsl') {
      const { vendor, architecture, device, description, isFallbackAdapter } = dev.gpu.adapterInfo
      if (isFallbackAdapter) return ''
      return [vendor, architecture, device, description].filter(Boolean).join(' ')
    }
    const gl = dev.gpu
    const ext = gl.getExtension('WEBGL_debug_renderer_info')
    return String(gl.getParameter(ext?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER))
  }
  const name = adapter()
  if (!name || /software|swiftshader|llvmpipe/i.test(name)) {
    dev.dispose()
    throw Error('하드웨어 가속 장치를 확인하세요.')
  }
  return { device: dev, adapter: name }
}
export type Connection = Awaited<ReturnType<typeof connect>>
export const studioView = studioFor<Exhibit>(stage)

/** Bind a declarative exhibit to the same renderer, frame ordering and device lifetime. */
export function studioFor<Model>(
  create: (env: Environment) => {
    document: ReturnType<typeof stage>['document']
    world: (
      body: Model,
      matte: boolean,
      revision: number,
    ) => ReturnType<ReturnType<typeof stage>['world']>
  },
) {
  return async function viewModel(
    { device }: Connection,
    lighting: string,
    truck: Model,
    camera: Camera,
    size: Size,
    matte = true,
    measure = false,
  ) {
    const asset = await fetch(lighting)
    if (!asset.ok) throw Error('스튜디오 환경 파일을 불러올 수 없습니다.')
    const env = await environmentResponse('studio', asset)
    const scene = create(env)
    const memory = allocations(device)
    const renderer = photoRenderer(memory.wrapped, env)
    let view: RenderView
    let revision = 1,
      clock = 0
    const worldFor = (body: Model, clay: boolean) => {
      const world = scene.world(body, clay, revision)
      if (!measure) return world
      return { ...world, environment: { ...world.environment, 'rally.revision': revision } }
    }
    try {
      view = await renderer.view({
        id: 'pickup',
        document: measure ? render.define('PickupRevision', scene.document, editStamp) : scene.document,
        world: worldFor(truck, matte),
        camera,
        size,
        jitter: true,
      })
    } catch (e) {
      renderer.dispose()
      throw e
    }
    let displayed = truck
    let clay = matte
    async function frame(
      next: Model,
      finish: boolean,
      cam: Camera,
      dim: Size,
      cut = true,
      current = () => true,
      submitted?: () => void,
    ) {
      if (displayed !== next || finish !== clay || cam !== camera || dim !== size) {
        const changed = displayed !== next || finish !== clay
        if (changed) revision++
        const world = changed ? worldFor(next, finish) : undefined
        await view.update({ camera: cam, size: dim, ...(world && { world }) })
        camera = cam
        size = dim
        displayed = next
        clay = finish
      }
      // Updating the view may compile new bindings asynchronously. Never submit
      // that draft if it was superseded while preparing it.
      if (!current()) return undefined
      view.render({ time: clock++ / 60, delta: 1 / 60, cut })
      submitted?.()
      await device.idle()
      const report = view.inspect()
      if (!report.execution.submitted) throw Error('표시 프레임을 제출하지 못했습니다.')
      return report.frame
    }
    return {
      frame,
      digest: env.digest,
      revision: () => revision,
      memory: memory.report,
      dispose() {
        view.dispose()
        renderer.dispose()
        return memory.report()
      },
    }
  }
}
