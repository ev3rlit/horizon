import * as modeling from 'everlight-engine/modeling'
import { lookAt, modelWorld, type ModelWorldOptions, type Vec3 } from '@everlight/rendering/host'
import { render } from '@everlight/rendering'
import { createWebGPUDevice } from '@everlight/rendering/webgpu'
import { createWebGL2Device } from '@everlight/rendering/webgl2'
import type { Camera, RenderView, RenderWorld } from '@everlight/rendering/host'
import { allocations, editStamp } from './rally/observation'
import { photoRenderer, photoDocument, photoSet, cove } from './rally/photography'
import { environmentResponse, type Environment } from './rally/environment'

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

/** Bind a declarative exhibit to the same renderer, frame ordering and device lifetime. */
export function studioFor<Model>(
  create: (env: Environment) => {
    document: ReturnType<typeof photoDocument>
    world: (body: Model, matte: boolean, revision: number) => RenderWorld
    motion?: (
      rest: RenderWorld,
      body: Model,
    ) => ((seconds: number, actionTime?: number) => RenderWorld) | undefined
    present?: (
      rest: RenderWorld,
      body: Model,
    ) => ((pose: RenderWorld) => RenderWorld) & {
      sources?: (
        mesh: string,
        vertex: number,
      ) => { mesh: string; point: number; weight: number; handle: number }[]
    }
  },
) {
  return async function viewModel(
    { device }: Connection,
    lighting: string,
    model: Model,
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
    let rest: RenderWorld
    let sample: ReturnType<NonNullable<typeof scene.motion>>
    let present: ReturnType<NonNullable<typeof scene.present>> | undefined
    try {
      rest = worldFor(model, matte)
      sample = scene.motion?.(rest, model)
      present = scene.present?.(rest, model)
      view = await renderer.view({
        id: 'pickup',
        document: measure ? render.define('PickupRevision', scene.document, editStamp) : scene.document,
        world: present ? present(rest) : rest,
        camera,
        size,
        jitter: true,
      })
    } catch (e) {
      renderer.dispose()
      throw e
    }
    let displayed = model
    let clay = matte
    let shown = rest
    let submittedWorld: RenderWorld | undefined
    let stillFrames = 0
    async function frame(
      next: Model,
      finish: boolean,
      cam: Camera,
      dim: Size,
      cut = true,
      current = () => true,
      submitted?: () => void,
      seconds?: number,
      actionTime?: number,
    ) {
      const changed = displayed !== next || finish !== clay
      if (changed) {
        revision++
        rest = worldFor(next, finish)
        sample = scene.motion?.(rest, next)
        present = scene.present?.(rest, next)
      }
      // Pose versions are local to this render view. Every pose starts from the
      // same authored meshes, including after a partial assembly or an undo.
      const pose = seconds === undefined || !sample ? rest : sample(seconds, actionTime)
      const moved = !changed && shown !== pose
      if (moved) revision++
      if (changed || moved || cam !== camera || dim !== size) {
        const world = changed || moved ? { ...(present ? present(pose) : pose), revision } : undefined
        await view.update({ camera: cam, size: dim, ...(world && { world }) })
        if (world) submittedWorld = world
        shown = pose
        stillFrames = 0
        camera = cam
        size = dim
        displayed = next
        clay = finish
      }
      // Updating the view may compile new bindings asynchronously. Never submit
      // that draft if it was superseded while preparing it.
      if (!current()) return undefined
      // Idle spans need no new GPU work once temporal accumulation is complete.
      if (sample && seconds !== undefined && !cut && !submitted && stillFrames >= 32)
        return view.inspect().frame
      view.render({ time: clock++ / 60, delta: 1 / 60, cut: cut || moved })
      stillFrames++
      submitted?.()
      await device.idle()
      const report = view.inspect()
      if (!report.execution.submitted) throw Error('표시 프레임을 제출하지 못했습니다.')
      return report.frame
    }
    return {
      frame,
      animated: () => !!sample,
      corner(mesh: string, triangle: number, corner: number) {
        const surface = submittedWorld?.meshes.find((m) => m.id === mesh)
        if (
          !surface ||
          !Number.isSafeInteger(triangle) ||
          triangle < 0 ||
          triangle * 3 >= surface.indices.length ||
          ![0, 1, 2].includes(corner)
        )
          return
        const vertex = surface.indices[triangle * 3 + corner]
        return {
          mesh,
          triangle,
          corner,
          vertex,
          revision,
          parents: present?.sources?.(mesh, vertex) ?? [],
        }
      },
      point(mesh: string, index: number) {
        const positions = submittedWorld?.meshes.find((m) => m.id === mesh)?.positions
        if (positions && index >= 0 && index * 3 + 2 < positions.length)
          return Array.from(positions.subarray(index * 3, index * 3 + 3))
      },
      digest: env.digest,
      revision: () => revision,
      samples: () => stillFrames,
      memory: memory.report,
      dispose() {
        view.dispose()
        renderer.dispose()
        return memory.report()
      },
    }
  }
}

export type Exhibit = Pick<modeling.ProjectEvaluation, 'artifact' | 'dimensions'> &
  Partial<Pick<modeling.ProjectEvaluation, 'values' | 'presentation'>>

/** Fixed exposure and framing shared by the live exhibits. */
export function lens(eye: Vec3, target: Vec3, aspect: number): Camera {
  return {
    position: eye,
    rotation: lookAt(eye, target),
    fov: 2 * Math.atan(Math.max(0.19, 0.364 / aspect)),
    near: 0.02,
    aperture: 8,
    shutter: 1 / 125,
    iso: 100,
  }
}

/** Attach the studio floor and lights without materializing a vehicle or its textures. */
export function photoStage(
  env: Environment,
  id: string,
  footprint: Parameters<typeof photoDocument>[4],
) {
  const place = photoSet(env)
  const reuse: ModelWorldOptions['reuse'] = new WeakMap()
  return {
    document: photoDocument('studio', env, 'photo', false, footprint),
    world(
      artifact: modeling.ModelArtifact,
      revision: number,
      paint: NonNullable<ModelWorldOptions['paint']>,
      contacts: Record<string, number>,
      lights: RenderWorld['lights'],
    ) {
      const world = modelWorld(artifact, { id, reuse, paint })
      return place(
        {
          ...world,
          revision,
          meshes: [...world.meshes, cove],
          instances: [
            ...world.instances,
            { id: 'floor', mesh: cove.id, surface: 'floor', position: [0, 0, 0], castShadow: false },
          ],
          surfaces: [...world.surfaces, { id: 'floor', program: 'standard', metallic: 0 }],
          lights: [env.key],
        },
        'studio',
        contacts,
        lights,
      )
    },
  }
}
