import type { ViewCamera } from '../../packages/scene/src/camera'
import * as T from 'three/webgpu'
import type { TerrainMesh } from '../../packages/engine/src/adaptive'

// A full binary subtree with n nodes has (n + 1) / 2 leaves. The worker
// writes those faces consecutively. We can split by spatial subtrees
// without copying, sorting or mutating the index used for ground queries.
export function terrainRanges(terrain: TerrainMesh, limit = 4096) {
  const { branches } = terrain
  const { positions, indices } = terrain.surround ?? terrain
  if (!Number.isInteger(limit) || limit < 1) throw new RangeError('잘못된 지형 배치 크기입니다.')
  const ranges: { start: number; count: number; bounds: T.Box3 }[] = []
  let start = 0
  function emit(count: number) {
    let x0 = Infinity,
      y0 = Infinity,
      z0 = Infinity,
      x1 = -Infinity,
      y1 = -Infinity,
      z1 = -Infinity
    const end = start + count
    for (let i = start; i < end; ++i) {
      const j = 3 * indices[i]
      const x = positions[j],
        y = positions[j + 1],
        z = positions[j + 2]
      x0 = Math.min(x0, x)
      y0 = Math.min(y0, y)
      z0 = Math.min(z0, z)
      x1 = Math.max(x1, x)
      y1 = Math.max(y1, y)
      z1 = Math.max(z1, z)
    }
    const bounds = new T.Box3(new T.Vector3(x0, y0, z0), new T.Vector3(x1, y1, z1)).expandByScalar(0.1)
    ranges.push({ start, count, bounds })
    start = end
  }
  function split(node: number, end: number) {
    const leaves = (end - node + 1) / 2
    if (leaves <= limit) return emit(leaves * 3)
    const right = branches![node]
    split(node + 1, right)
    split(right, end)
  }
  if (branches) split(0, branches.length)
  // The outer rings are continuous strips without RTIN nodes. Draw them
  // together. Both surfaces keep their existing shared boundary normals.
  if (start < indices.length) emit(indices.length - start)
  return ranges
}

// Only split at the largest gaps. Drawing a smaller hidden interval costs
// less than another submission on a tiler. This is the minimum index count
// for a fixed number of contiguous calls, without repacking a vertex or
// index buffer. The returned spans are reused by the next call.
export const terrainDrawLimit = 4
export const terrainShadowLayer = 2
export function terrainVisibility(terrain: TerrainMesh, level?: number) {
  const ranges = terrainRanges(terrain)
  const clip = new T.Matrix4(),
    offset = new T.Matrix4(),
    frustum = new T.Frustum()
  const mirror =
    level === undefined ? undefined : new T.Matrix4().makeScale(1, -1, 1).setPosition(0, 2 * level, 0)
  const reflected = new T.Frustum()
  const gaps = Array.from({ length: terrainDrawLimit - 1 }, () => ({ start: 0, count: 0 }))
  const draws = Array.from({ length: terrainDrawLimit }, () => ({ start: 0, count: 0 }))
  return (camera: ViewCamera, origin: T.Vector3) => {
    camera.updateMatrixWorld()
    offset.makeTranslation(-origin.x, -origin.y, -origin.z)
    clip.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).multiply(offset)
    frustum.setFromProjectionMatrix(clip, camera.coordinateSystem, camera.reversedDepth)
    // Reflect the uncut lens in the water. Oblique clipping only removes
    // more triangles. The mirror and main pass can now share one selection.
    if (mirror)
      reflected.setFromProjectionMatrix(
        clip.multiply(mirror),
        camera.coordinateSystem,
        camera.reversedDepth,
      )
    for (const gap of gaps) gap.count = 0
    for (const draw of draws) draw.count = 0
    let first = -1,
      end = 0
    for (const { start, count, bounds } of ranges) {
      if (!frustum.intersectsBox(bounds) && !(mirror && reflected.intersectsBox(bounds))) continue
      if (first < 0) first = start
      else if (start - end >= 3 * 4096) {
        let smallest = gaps[0]
        for (const gap of gaps) if (gap.count < smallest.count) smallest = gap
        if (start - end > smallest.count) {
          smallest.start = end
          smallest.count = start - end
        }
      }
      end = start + count
    }
    if (first < 0) return draws
    gaps.sort((a, b) => a.start - b.start)
    let i = 0
    for (const gap of gaps)
      if (gap.count) {
        draws[i].start = first
        draws[i++].count = gap.start - first
        first = gap.start + gap.count
      }
    draws[i].start = first
    draws[i].count = end - first
    return draws
  }
}

// The full index remains on the directional-shadow layer. Occluders can
// cast into the visible area from behind the eye. Normal and index buffers
// are shared by all four children and the full caster.
export function splitTerrain(land: T.Mesh, terrain: TerrainMesh, level?: number) {
  const select = terrainVisibility(terrain, level)
  const g = land.geometry
  land.layers.set(terrainShadowLayer)
  g.computeBoundingSphere()
  const chunks = Array.from({ length: terrainDrawLimit }, () => {
    const geo = new T.BufferGeometry()
    for (const [key, attr] of Object.entries(g.attributes)) geo.setAttribute(key, attr)
    geo.setIndex(g.index)
    geo.boundingSphere = g.boundingSphere
    const part = new T.Mesh(geo, land.material)
    part.receiveShadow = true
    part.frustumCulled = false
    land.add(part)
    return part
  })
  return (camera: ViewCamera, origin: T.Vector3) => {
    const selection = select(camera, origin)
    for (let i = 0; i < chunks.length; i++) {
      const { start, count } = selection[i]
      chunks[i].visible = count > 0
      chunks[i].geometry.setDrawRange(start, count)
    }
  }
}
