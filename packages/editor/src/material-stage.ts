import type { Document } from '@everlight/rendering'
import {
  createRenderer,
  lookAt,
  planeMesh,
  sphereMesh,
  type RenderWorld,
  type RenderView,
  type Vec3,
} from '@everlight/rendering/host'
import { createWebGL2Device } from '@everlight/rendering/webgl2'

export const lights = { studio: '스튜디오', side: '측면광', sky: '하늘광' }
export type MaterialLight = keyof typeof lights
export type MaterialView = {
  renderDocument: Document
  finish: string
  digest: string
  light: MaterialLight
  inputs?: Readonly<Record<string, number>>
  onTiming?: (ms: number | null) => void
}
const size = 384

/** Lighting changes share the same sphere, patch and camera in one display session. */
export function createMaterialScene() {
  let revision = 0
  const meshes = [
    sphereMesh('sphere', { radius: 0.45, segments: 72 }),
    planeMesh('patch', { width: 1.38, depth: 1.38 }),
  ]
  const eye: Vec3 = [0, 1.06, 2.05]
  const camera = {
    position: eye,
    rotation: lookAt(eye, [0, 0.42, 0]),
    fov: 0.65,
    near: 0.05,
    aperture: 11,
    shutter: 1 / 125,
    iso: 100,
  }
  function world({
    finish,
    light,
    inputs,
  }: Pick<MaterialView, 'finish' | 'light' | 'inputs'>): RenderWorld {
    return {
      id: 'material-preview',
      revision: ++revision,
      meshes,
      textures: [],
      surfaces: [{ id: 'finish', program: finish }],
      instances: [
        { id: 'ball', mesh: 'sphere', surface: 'finish', position: [0, 0.45, 0] },
        { id: 'base', mesh: 'patch', surface: 'finish', position: [0, 0, 0] },
      ],
      lights:
        light === 'sky'
          ? []
          : [
              {
                kind: 'directional',
                id: 'sun',
                direction: light === 'side' ? [-0.97, -0.13, 0.15] : [0.55, -0.62, -0.5],
                color: [1, 0.97, 0.92],
                illuminance: 6e4,
              },
            ],
      environment: { ...inputs },
    }
  }
  return { world, camera }
}

/** Keep up to six pictures per session. A new frame uses the same compiled declaration as the 2D bake. */
export function createMaterialStage() {
  const results = new Map<string, { image: ImageData; ms: number | null }>()
  // Device submissions are not view frame numbers. Join on the submission reported by
  // the renderer so a late query can never label a different graph or light preset.
  const observations = new Map<number, number | null>()
  let pending = Promise.resolve()
  let device: Awaited<ReturnType<typeof createWebGL2Device>> | undefined
  let renderer: ReturnType<typeof createRenderer> | undefined
  let view: RenderView | undefined
  let current: Document | undefined
  let closed = false
  const canvas = document.createElement('canvas')
  const copy = document.createElement('canvas')
  copy.width = copy.height = size
  const context = copy.getContext('2d')!
  const { world, camera } = createMaterialScene()
  async function prepare(frame: MaterialView, signal: AbortSignal) {
    if (closed || signal.aborted) return
    const key = JSON.stringify([frame.digest, frame.finish, frame.light, frame.inputs])
    const cached = results.get(key)
    if (cached) {
      frame.onTiming?.(cached.ms)
      return cached.image
    }
    if (!device)
      device = await createWebGL2Device({
        canvas,
        timing: true,
        onTiming: (observation) => {
          observations.set(observation.frame, observation.missing ? null : observation.gpu)
          if (observations.size > 32) observations.delete(observations.keys().next().value!)
        },
      })
    if (closed || signal.aborted) return
    renderer ??= createRenderer({ device })
    const document = frame.renderDocument
    const scene = world(frame)
    if (!view)
      view = await renderer.view({
        id: 'material-stage',
        document,
        world: scene,
        camera,
        size: [size, size],
      })
    else await view.update({ world: scene, ...(current !== document && { document }) })
    current = document
    if (closed || signal.aborted) return
    view.render({ time: 0, delta: 0 })
    // WebGL's drawing buffer is transient. Copy it synchronously before yielding to the browser.
    context.drawImage(canvas, 0, 0)
    const image = context.getImageData(0, 0, size, size)
    if (results.size >= 6) results.delete(results.keys().next().value!)
    const result: { image: ImageData; ms: number | null } = { image, ms: null }
    results.set(key, result)
    if (frame.onTiming) {
      const report = view.inspect()
      const target = report.frame
      const read = (current: typeof report, remaining: number) => {
        if (closed || signal.aborted || current.frame !== target) return
        const timing = current.timing
        if (timing && timing.frame === target && timing.submission !== undefined) {
          result.ms = observations.get(timing.submission) ?? null
          frame.onTiming?.(result.ms)
        } else if (remaining > 0) {
          // Poll without additional submissions. Absent and disjoint timestamps stay null.
          setTimeout(() => {
            if (!closed && !signal.aborted && view) read(view.inspect(), remaining - 1)
          }, 16)
        } else frame.onTiming?.(null)
      }
      read(report, 20)
    }
    return image
  }
  return {
    draw(frame: MaterialView, signal: AbortSignal) {
      const job = pending.then(() => prepare(frame, signal))
      pending = job.then(
        () => {},
        () => {},
      )
      return job
    },
    dispose() {
      closed = true
      void pending.then(() => {
        results.clear()
        observations.clear()
        renderer?.dispose()
        device?.dispose()
        device?.gpu.getExtension('WEBGL_lose_context')?.loseContext()
      })
    },
  }
}
