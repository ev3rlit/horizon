import * as T from 'three/webgpu'
import type { World } from '../../engine/world'
import type { Frame } from '../../engine/time'
import type { Geometry } from '../../engine/compile'
import { ThreeRenderer, type TraceAttachment } from '../renderer'
import { shaderDevice } from '../diagnostics'
import { checkOptions, integrate, type TraceOptions } from './gpu'
import { sceneTree } from './scene'

function measure(data: Float32Array) {
  let count = 0,
    umbra = 0,
    partial = 0,
    mean = 0
  for (let i = 0; i < data.length; i += 4) {
    const v = data[i + 3]
    if (v === -1) continue
    const luminance = data[i] * 0.2126 + data[i + 1] * 0.7152 + data[i + 2] * 0.0722
    if (!Number.isFinite(luminance + v) || luminance < 0 || v < 0 || v > 1)
      throw Error('광량버퍼에 유효하지 않은 값이 있습니다.')
    count++
    if (v === 0) umbra++
    else if (v < 1) partial++
    mean += luminance
  }
  return { hits: count, umbra, partial, mean: mean / Math.max(1, count) }
}

// Isolate both the temporary GPU objects and the camera from the live
// viewport. Editing, playback or a resize cannot change a pending shot.
export async function renderStill(world: World, data: Geometry, view: Frame, options: TraceOptions) {
  checkOptions(options)
  if (!world.terrain.elevation?.dunes?.transport || world.water || world.architecture.features.length)
    throw Error('이 경로 추적 모드는 사막의 불투명 지형과 암석을 지원합니다.')
  const { width, height, signal, progress } = options
  signal.throwIfAborted()
  const start = performance.now()
  const renderer = await ThreeRenderer.create(document.createElement('canvas'))
  const map = new T.DataTexture(new Float32Array([0, 0, 0, -1]), 1, 1, T.RGBAFormat, T.FloatType)
  map.minFilter = map.magFilter = T.NearestFilter
  map.needsUpdate = true
  let stage: ReturnType<typeof renderer.prepare> | undefined
  try {
    if (renderer.backend !== 'WebGPU' || renderer.device.software)
      throw Error('경로 추적에는 하드웨어 WebGPU가 필요합니다.')
    const frame = { ...view, render: { ...view.render, resolution: 1 } }
    renderer.resize(width, height)
    let setup!: Parameters<TraceAttachment['bind']>
    progress?.('표면 준비', 0)
    stage = renderer.prepare(world, data, {
      map,
      bind: (...args) => {
        setup = args
      },
    })
    await stage.ready
    signal.throwIfAborted()
    stage.draw(frame)
    await renderer.submitted()
    const [gpu, scene, camera, chart] = setup
    const device = shaderDevice(gpu)!
    const combined = AbortSignal.any([signal, renderer.lost])
    progress?.('삼각형 정렬', 0)
    const tree = await sceneTree(scene, camera, frame, combined)
    const prepared = performance.now()
    const field = await integrate(device, tree, camera, frame, chart?.(), {
      ...options,
      signal: combined,
    })
    const finished = performance.now()
    combined.throwIfAborted()
    progress?.('표면 합성', 1)
    const stats = measure(field)
    map.dispose()
    map.image = { data: field, width, height }
    map.needsUpdate = true
    const pixels = await renderer.capture(stage, frame, frame)
    await renderer.submitted()
    combined.throwIfAborted()
    return {
      pixels,
      stats: {
        ...stats,
        width,
        height,
        samples: options.samples,
        bounces: options.bounces,
        triangles: tree.faces.length / 4,
        nodes: tree.nodes.length / 8,
        depth: tree.depth,
        gpu: renderer.device.name,
        prepareMs: Math.round(prepared - start),
        traceMs: Math.round(finished - prepared),
        totalMs: Math.round(performance.now() - start),
      },
    }
  } finally {
    stage?.dispose()
    map.dispose()
    await renderer.dispose()
  }
}
