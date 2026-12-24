import * as T from 'three/webgpu'
import type { Hierarchy, Cluster } from './archive'
import type { PageCache } from './residency'

// Predict four submissions ahead in world space. Never extrapolate a seek.
export function predictEye(eye: T.Vector3, previous: T.Vector3, predicted: T.Vector3) {
  const step = predicted.subVectors(eye, previous).length()
  previous.copy(eye)
  if (!(step > 1e-5 && step <= 2)) return false
  predicted.multiplyScalar(4).clampLength(0, 3).add(eye)
  return true
}

// Each group is a replacement, not an independent LOD toggle. A coarser
// regrouping may split our parents across multiple pages. A partial match
// must keep all of its current triangles until the final dependency arrives.
export function selectCut(
  cache: Pick<PageCache, 'archive' | 'page'>,
  variant: Hierarchy,
  transform: T.Matrix4,
  eye: T.Vector3,
  scale: number,
  focalOverError: number,
  prefetch = false,
  orthographic = false,
) {
  const active = new Map<number, Cluster>()
  const point = new T.Vector3()
  const signature: number[] = []
  const add = (id: number, clusters: Cluster[]) => {
    const start = cache.archive.pages[id].start
    for (let i = 0; i < clusters.length; i++) active.set(start + i, clusters[i])
  }
  add(variant.root, cache.page(variant.root, Infinity)!)
  for (const group of variant.groups) {
    const [x, y, z, radius] = group.sphere
    point.set(x, y, z).applyMatrix4(transform)
    const near = orthographic ? 1 : Math.max(0.001, point.distanceTo(eye) - radius * scale)
    const ratio = (group.error * scale * focalOverError) / near
    if (ratio <= 1 || !group.parents.every((id) => active.has(id))) continue
    // Visible requests have ratio > 1 and always outrank speculation.
    const page = cache.page(group.page, prefetch ? ratio / (1 + ratio) : ratio)
    if (!page) continue
    for (const id of group.parents) active.delete(id)
    add(group.page, page)
    signature.push(group.page)
  }
  return { key: signature.join('.'), active }
}

// Copy each dictionary vertex at most once. Shared edges keep exactly the
// original positions, normals and atlas seams even across different pages.
export function buildCut(source: T.BufferGeometry, clusters: Map<number, Cluster>) {
  const remap = new Map<number, number>()
  let count = 0
  for (const c of clusters.values()) count += c.indices.length
  const indices = new Uint16Array(count)
  let at = 0
  for (const c of clusters.values())
    for (const v of c.indices) {
      let index = remap.get(v)
      if (index === undefined) {
        index = remap.size
        remap.set(v, index)
      }
      indices[at++] = index
    }
  const geometry = new T.BufferGeometry()
  for (const name of ['position', 'normal', 'uv']) {
    const attr = source.getAttribute(name)
    const data = new Float32Array(remap.size * attr.itemSize)
    for (const [v, i] of remap)
      for (let k = 0; k < attr.itemSize; k++)
        data[i * attr.itemSize + k] = attr.array[v * attr.itemSize + k]
    geometry.setAttribute(name, new T.BufferAttribute(data, attr.itemSize))
  }
  geometry.setIndex(new T.BufferAttribute(indices, 1))
  geometry.computeBoundingSphere()
  return geometry
}
