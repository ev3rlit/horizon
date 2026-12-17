import * as T from 'three/webgpu'
import type { MeshletDrawingPipeline } from 'three/addons/pipelines/MeshletDrawingPipeline.js'
import type { VirtualOptions } from './runtime'

// r187 only accepts standard depth on WebGPU. The regular draw still uses
// the same streamed DAG cut on WebGL 2, reversed depth and diagnostic MRTs.
export function clusterRaster(gpu: T.WebGPURenderer, camera: T.Camera, settings?: VirtualOptions) {
  let pipeline: MeshletDrawingPipeline | undefined
  let closed = false
  let preparing = false
  const prepared = new WeakSet<T.BufferGeometry>()
  const reason =
    !settings || settings.raster === 'standard'
      ? ''
      : gpu.coordinateSystem !== T.WebGPUCoordinateSystem
        ? 'WebGL 2'
        : settings.raster !== 'direct' && gpu.reversedDepthBuffer
          ? 'Reversed Z'
          : ''
  async function load() {
    if (!settings || settings.raster === 'standard' || settings.raster === 'direct' || reason) return
    const { ready } = await import('three/addons/utils/MeshletGeometryUtils.js')
    await ready
    const options = {
      lodThreshold: 0,
      maxRasterSize: 2,
      occlusionCulling: settings.occlusion,
      debug: settings.debug,
    }
    const Constructor =
      settings.raster === 'hybrid'
        ? (await import('three/addons/pipelines/VisibilityBufferDrawingPipeline.js'))
            .VisibilityBufferDrawingPipeline
        : (await import('three/addons/pipelines/MeshletDrawingPipeline.js')).MeshletDrawingPipeline
    if (!closed) pipeline = new Constructor(options)
  }
  return {
    ready: load(),
    // During playback r187 processes one geometry per projection. A paused
    // viewport needs to finish that work even when no more pages arrive.
    async prepareStill(group: T.Group) {
      const current = pipeline
      if (!current || preparing) return false
      preparing = true
      let changed = false
      try {
        for (const mesh of [...group.children]) {
          if (closed) return false
          if (
            !(mesh instanceof T.InstancedMesh) ||
            !mesh.visible ||
            mesh.parent !== group ||
            prepared.has(mesh.geometry)
          )
            continue
          // Only queue one live mesh at a time. A seek can retire the
          // remaining geometries while the pipeline yields to the host.
          await current.prepareAsync(mesh, camera)
          prepared.add(mesh.geometry)
          changed = true
        }
        return changed && !closed
      } finally {
        preparing = false
      }
    },
    get stats() {
      return {
        raster: pipeline ? settings!.raster : 'standard',
        reason,
        drawn: pipeline?.info.clusters ?? 0,
      }
    },
    draw(enabled: boolean, submit: (pull: boolean) => void) {
      if (!pipeline || !enabled) return submit(false)
      const previous = gpu.drawingPipeline
      try {
        gpu.drawingPipeline = pipeline
        submit(true)
      } finally {
        gpu.drawingPipeline = previous
      }
    },
    dispose() {
      closed = true
      pipeline?.dispose()
      pipeline = undefined
    },
  }
}
