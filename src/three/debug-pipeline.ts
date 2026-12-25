import type { ViewCamera } from '../../packages/scene/src/camera'
import * as T from 'three/webgpu'
import { float, ivec2, screenCoordinate, textureLoad, uniform, vec3, vec4 } from 'three/tsl'
import type { Frame } from '../../packages/engine/src/time'
import { CameraHistory, surfaceTarget } from './surface-buffer'
import { depthReduction, lastDepthLevel } from './depth-pyramid'
import { compileGraph, type RenderPass, type RenderPlan } from '../../packages/scene/src/render-graph'
import { present, renderTo } from './render-state'

export const debugViews = {
  color: '최종 색상',
  depth: '불투명 깊이',
  normal: '월드 법선',
  material: '재질 구분',
  velocity: '카메라 속도',
  shadow: '그림자 가시율',
  lod: '식생 LOD',
} as const
export type DebugView = keyof typeof debugViews
export type Inspection = Exclude<DebugView, 'color'>

export interface DebugSupport {
  maxAttachments: number
  maxAttachmentBytes: number
  floatTarget: boolean
}
export function supportsMRT(support: DebugSupport) {
  return support.floatTarget && support.maxAttachments >= 3 && support.maxAttachmentBytes >= 24
}

export function supportedView(view: Inspection, level: number, support: DebugSupport) {
  if (!supportsMRT(support)) view = 'depth'
  return { view, level: view === 'depth' && support.floatTarget ? level : 0 }
}

// Inspection is lazy and isolated from the color and export paths. Single
// sample depth and attributes describe the same surface, including on WebGL.
export function debugPipeline(
  gpu: T.WebGPURenderer,
  camera: ViewCamera,
  origin: T.Vector3,
  visibility: RenderPass<Frame>,
  renderScene: () => void,
  support: DebugSupport,
) {
  const size = new T.Vector2()
  const history = new CameraHistory()
  const mrt = supportsMRT(support)
  const target = surfaceTarget(mrt ? history : undefined)
  const near = uniform(camera.near)
  const far = uniform(camera.far)
  const passes: RenderPass<Frame>[] = [
    visibility,
    {
      name: mrt ? 'opaque-mrt' : 'opaque-depth',
      reads: ['visible'],
      writes: mrt
        ? ['opaque-hdr', 'depth', 'normal-material', 'velocity-shadow-lod']
        : ['opaque-hdr', 'depth'],
      run(frame) {
        target.setSize(size.x, size.y)
        near.value = camera.near
        far.value = camera.far
        history.begin(frame.t, origin, size.x, size.y)
        // Do not overwrite attributes of the riverbed with water that
        // alpha-blends without writing depth.
        const transparent = gpu.transparent
        try {
          gpu.transparent = false
          renderTo(gpu, target, renderScene)
        } finally {
          gpu.transparent = transparent
        }
      },
    },
  ]
  const levels: ReturnType<typeof depthReduction>[] = []
  const plans = new Map<string, RenderPlan<Frame>>()
  const composites: T.RenderPipeline[] = []
  function depthAt(level: number): T.Texture {
    return level ? levels[level - 1].target.texture : target.depthTexture!
  }
  function visualize(view: Inspection, level: number) {
    const pixel = ivec2(screenCoordinate)
    if (view === 'depth') {
      const coord = ivec2(screenCoordinate.div(2 ** level))
      const raw = textureLoad(depthAt(level), coord).r
      const z = gpu.reversedDepthBuffer ? raw : raw.oneMinus()
      const distance = 'fov' in camera
        ? near.mul(far).div(z.mul(far.sub(near)).add(near))
        : far.sub(z.mul(far.sub(near)))
      const grey = distance.add(1).log2().div(far.add(1).log2())
      return vec4(vec3(grey), 1)
    }
    const surface = textureLoad(target.textures[1], pixel)
    const motion = textureLoad(target.textures[2], pixel)
    switch (view) {
      case 'normal':
        return vec4(surface.rgb.mul(0.5).add(0.5), 1)
      case 'material':
        return vec4(vec3(0.618, 0.382, 0.754).mul(surface.a).fract(), 1)
      case 'velocity':
        return vec4(motion.xy.mul(32).add(0.5), float(0.5), 1)
      case 'shadow':
        return vec4(vec3(motion.z), 1)
      case 'lod':
        return vec4(
          vec3(motion.w.equal(1).toFloat(), motion.w.equal(2).toFloat(), motion.w.equal(3).toFloat()),
          1,
        )
    }
  }
  function compile(view: Inspection, level: number) {
    while (levels.length < level) {
      const i = levels.length
      const step = depthReduction(depthAt(i), gpu.reversedDepthBuffer, i + 1)
      passes.push({
        name: step.target.texture.name,
        reads: [i ? 'depth-' + i : 'depth'],
        writes: [step.target.texture.name],
        run: () => step.draw(gpu),
      })
      levels.push(step)
    }
    const source =
      view === 'depth'
        ? level
          ? 'depth-' + level
          : 'depth'
        : view === 'normal' || view === 'material'
          ? 'normal-material'
          : 'velocity-shadow-lod'
    const composite = new T.RenderPipeline(gpu, visualize(view, level))
    composite.outputColorTransform = false
    composites.push(composite)
    const resolve: RenderPass<Frame> = {
      name: 'show-' + view,
      reads: [source],
      writes: ['display'],
      run: () => present(gpu, composite),
    }
    return compileGraph([...passes, resolve], ['display'])
  }
  return {
    history,
    get slots() {
      return 1 + levels.length
    },
    resize(width: number, height: number) {
      target.setSize(width, height)
      for (const step of levels) {
        width = Math.ceil(width / 2)
        height = Math.ceil(height / 2)
        step.target.setSize(width, height)
      }
    },
    draw(frame: Frame, view: Inspection, level: number) {
      gpu.getDrawingBufferSize(size)
      level = Math.min(level, lastDepthLevel(size.x, size.y))
      const key = view + level
      let plan = plans.get(key)
      if (!plan) {
        plan = compile(view, level)
        plans.set(key, plan)
      }
      plan.run(frame)
      history.commit(frame.t, camera, origin, size.x, size.y)
      return plan
    },
    dispose() {
      for (const composite of composites) composite.dispose()
      for (const step of levels) step.dispose()
      target.dispose()
    },
  }
}
