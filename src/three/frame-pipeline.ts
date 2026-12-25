import type { ViewCamera } from '../../packages/scene/src/camera'
import { beachOcclusion } from './coast/occlusion'
import { debugPipeline, type DebugSupport, type DebugView } from './debug-pipeline'
import * as T from 'three/webgpu'
import { mix, texture, vec4 } from 'three/tsl'
import { bloom } from 'three/addons/tsl/display/BloomNode.js'
import type { Frame } from '../../packages/engine/src/time'
import { compileGraph, TargetPool, type RenderPass, type RenderPlan } from '../../packages/scene/src/render-graph'
import { renderTo, present } from './render-state'
import { riverLayer, type RiverSource } from './river-optics'

export function framePipeline(
  gpu: T.WebGPURenderer,
  scene: T.Scene,
  camera: ViewCamera,
  opaque: boolean,
  origin: T.Vector3,
  support: DebugSupport,
  visibility: (frame: Frame) => void,
  river?: RiverSource,
  coast=false,
  contact=true,
) {
  const pool = new TargetPool<T.RenderTarget>()
  let bloomReady = false
  const renderScene = () => gpu.render(scene, camera)
  const resolveInputs = river ? ['hdr', 'river'] : ['hdr']
  const visible: RenderPass<Frame> = { name: 'visibility', writes: ['visible'], run: visibility }
  const passes: RenderPass<Frame>[] = [
    visible,
    { name: 'scene-direct', reads: ['visible'], writes: ['direct'], run: renderScene },
    {
      name: 'scene-hdr',
      reads: ['visible'],
      writes: river ? ['hdr', 'opaque-depth'] : ['hdr'],
      run: () => renderTo(gpu, target, renderScene),
    },
    {
      // Three schedules its own blur chain immediately before this composite.
      name: 'bloom-resolve',
      reads: resolveInputs,
      writes: ['bloom'],
      run(frame) {
        glow.strength.value = frame.render.bloom
        present(gpu, composite)
        bloomReady = true
      },
    },
  ]
  const transient = new Map([['hdr', 'rgba16f-msaa']])
  if (river) {
    transient.set('river', 'rgba16f')
    passes.push({
      name: 'river-refraction',
      reads: ['hdr', 'opaque-depth'],
      writes: ['river'],
      run() {
        const mask = camera.layers.mask
        const alpha = gpu.getClearAlpha()
        try {
          // The main scene is already resolved. The mirror retains its own
          // camera mask and can still see the valley, never this layer.
          camera.layers.set(riverLayer)
          gpu.setClearAlpha(0)
          renderTo(gpu, layer!, renderScene)
        } finally {
          gpu.setClearAlpha(alpha)
          camera.layers.mask = mask
        }
      },
    })
  }
  const lit = compileGraph(passes, ['bloom'], { transient })
  const target = pool.acquire(
    lit,
    'hdr',
    () => river?.target ?? new T.RenderTarget(1, 1, { type: T.HalfFloatType, samples: gpu.samples }),
  )
  const layer = river
    ? pool.acquire(lit, 'river', () => {
        const target = new T.RenderTarget(1, 1, { type: T.HalfFloatType, depthBuffer: false })
        target.texture.name = 'river-refraction'
        return target
      })
    : undefined
  const base = texture(target.texture)
  const water = layer && texture(layer.texture)
  // Coast spray blends into the ocean target in premultiplied form,
  // including pixels over an exposed rock with no water behind them.
  const merge=(under:T.Node<'vec3'>)=>water?(coast?
    under.mul(water.a.oneMinus()).add(water.rgb):mix(under,water.rgb,water.a)):under
  const hdr = water ? vec4(merge(base.rgb), 1) : base
  const beach=coast && river && contact?beachOcclusion(river, 'top' in camera):undefined
  const color=beach?merge(base.rgb.mul(beach.visibility)):hdr.rgb
  const glow = bloom(hdr, 0.2, 0.5, 0.96)
  // Multiple indexed draws can happen within a single animation frame.
  glow.updateBeforeType = 'render'
  // MSAA consumed the alpha-to-coverage mask. Never export that mask as PNG alpha.
  const composite = new T.RenderPipeline(gpu, opaque ? vec4(color.add(glow.rgb), 1) : hdr.add(glow))
  const resolve = opaque ? new T.RenderPipeline(gpu, vec4(color, 1)) : undefined
  if (resolve)
    passes.push({
      name: 'resolve',
      reads: resolveInputs,
      writes: ['opaque'],
      run: () => present(gpu, resolve),
    })
  const plain = compileGraph(passes, [opaque ? 'opaque' : 'direct'], { transient })
  let current: RenderPlan<Frame> | undefined
  let debug: ReturnType<typeof debugPipeline> | undefined
  return {
    draw(frame: Frame, view: DebugView, level: number) {
      // Release inactive targets on raster changes too. A reference export
      // from a debug view must not keep its full-size HDR and blur chain.
      const { width, height } = gpu.domElement
      if (target.width !== width || target.height !== height) {
        target.setSize(width, height)
        layer?.setSize(width, height)
        debug?.resize(width, height)
        if (bloomReady) glow.setSize(Math.max(32, width), Math.max(32, height))
      }
      if (view !== 'color') {
        debug ??= debugPipeline(gpu, camera, origin, visible, renderScene, support)
        current = debug.draw(frame, view, level)
        return
      }
      debug?.history.reset()
      // Three's fifth blur is floor(size/32). A collapsed viewport must
      // not submit zero-sized textures or divide by zero in the blur.
      const plan = frame.render.bloom > 0 && Math.min(width, height) >= 32 ? lit : plain
      beach?.update(camera.near, camera.far, camera.projectionMatrix.elements[5] / 2)
      plan.run(frame)
      current = plan
    },
    inspect() {
      if (!current) return
      return {
        passes: current.passes,
        resources: current.resources,
        slots: pool.size + (debug?.slots ?? 0),
      }
    },
    dispose() {
      current = undefined
      debug?.dispose()
      resolve?.dispose()
      composite.dispose()
      glow.dispose()
      pool.dispose()
    },
  }
}
