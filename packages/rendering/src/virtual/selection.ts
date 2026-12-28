import { cameraPlanes, sphereInFrustum } from '../scene/camera'
import { add, rotate, subtract } from '../scene/math'
import type { Instance, Mesh, Vec3 } from '../scene/types'
import type { GeometryPage, GeometryView, VirtualMesh } from './types'

function projection({ camera, size }: GeometryView) {
  return {
    position: camera.position,
    planes: cameraPlanes(camera, size[0] / size[1]),
    focal: size[1] / (2 * Math.tan(camera.fov / 2)),
    near: camera.near,
  }
}

// Match the nearest-sphere error test in scene/cull. Use unjittered planes and
// subtract the camera before adding the local offset, including in large worlds.
function projectedError(
  page: GeometryPage,
  instance: Instance,
  scale: Vec3,
  largest: number,
  eyes: readonly ReturnType<typeof projection>[],
) {
  const [x, y, z] = page.center
  const local: Vec3 = [x * scale[0], y * scale[1], z * scale[2]]
  const offset = instance.rotation ? rotate(instance.rotation, local) : local
  const radius = page.radius * largest
  let pixels = 0
  for (const eye of eyes) {
    const center = add(subtract(instance.position, eye.position), offset)
    if (!sphereInFrustum(eye.planes, center, radius)) continue
    const distance = Math.max(eye.near, Math.hypot(...center) - radius)
    pixels = Math.max(pixels, (page.error * largest * eye.focal) / distance)
  }
  return pixels
}

/** Selects one complete, resident cut per instance for all eyes and shadow passes.
 * Demand includes fine descendants while their dependencies are still in flight. */
export function createPageSelector(meshes: readonly VirtualMesh[]) {
  const pages = new Map<string, GeometryPage>()
  const assets = new Map<string, { root: GeometryPage; triangles: number }>()
  for (const mesh of meshes) {
    let triangles = 0
    for (const page of mesh.pages) {
      pages.set(page.id, page)
      if (!page.children.length) triangles += page.triangles
    }
    assets.set(mesh.id, { root: pages.get(mesh.root)!, triangles })
  }
  let previous = new Map<string, Set<string>>()

  return (
    instances: readonly Instance[],
    views: readonly GeometryView[],
    get: (id: string) => Mesh | undefined,
    pixels: number,
  ) => {
    const eyes = views.map(projection)
    const demand = new Map<string, number>()
    const cuts = new Map<string, readonly string[]>()
    const expanded = new Map<string, Set<string>>()
    let fallbacks = 0
    let selectedTriangles = 0
    let sourceTriangles = 0
    for (const instance of instances) {
      const asset = assets.get(instance.mesh)
      if (!asset) continue
      sourceTriangles += asset.triangles
      const s = instance.scale ?? 1
      const scale: Vec3 = typeof s === 'number' ? [s, s, s] : s
      const largest = Math.max(Math.abs(scale[0]), Math.abs(scale[1]), Math.abs(scale[2]))
      const history = previous.get(instance.id)
      let wanted: Set<string> | undefined
      const cut: string[] = []
      const visit = (page: GeometryPage, active: boolean) => {
        const { id, children } = page
        if (children.length && pixels !== Infinity) {
          const score = pixels === 0 ? 1 : projectedError(page, instance, scale, largest, eyes)
          // As in ordinary LOD, require 15% headroom to coarsen. A forced
          // reference frame must not bias subsequent adaptive selection.
          if (score > pixels * (history?.has(id) ? 0.85 : 1)) {
            if (pixels > 0) (wanted ??= new Set()).add(id)
            if (score > (demand.get(id) ?? 0)) demand.set(id, score)
            const replace = active && children.every((child) => get(child) !== undefined)
            for (const child of children) visit(pages.get(child)!, replace)
            if (replace) return
            if (active) fallbacks++
          }
        }
        // Even a single missing child keeps the whole parent. Drawing
        // offscreen branches at this cut preserves their shadows.
        if (active) {
          cut.push(id)
          selectedTriangles += page.triangles
        }
      }
      visit(asset.root, true)
      if (wanted) expanded.set(instance.id, wanted)
      cuts.set(instance.id, cut)
    }
    previous = expanded
    return { demand, cuts, fallbacks, selectedTriangles, sourceTriangles }
  }
}
