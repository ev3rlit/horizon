import * as T from 'three/webgpu'
import { hash } from '../engine/terrain'
import { smooth } from '../engine/time'
import type { Boulder } from '../engine/rocks'
import { rockLayer, rangeLayer } from './contact'
import { scanShape, type availableScans } from './scan-pack'

// Use the measured families for their respective size bands. Choose
// the chart independently of yaw so the same face is not always lit.
// Overlap the bands to avoid a row of identical pointed silhouettes.
export function volcanicShape({ center: [x, , z], scale: [width] }: Boulder) {
  const u = hash(Math.floor(x * 64), Math.floor(z * 64), 0x1f7bcd33)
  if (width < 0.65) return u < 0.53 ? 0 : 1
  if (width < 1.65) return u < 0.55 ? 1 : 2
  if (width < 4.3) return u < 0.29 ? 1 : u < 0.67 ? 2 : 3
  // The Nordic slab is 12.1 m across. Increasing its share at larger
  // scales avoids stretching a 1.4 m block over an entire hillside.
  return u < 0.46 - 0.27 * smooth(4.3, 9, width) ? 2 : 3
}

// Shape index, coarse shadow mesh and vertical scale. The chart builder
// normalized all three axes. Restore the broad base of the Nordic slab
// and allow some of the authored height variation to remain.
export const volcanicBases = [
  { level: 0, height: 1 },
  { level: 1, height: 0.865 },
  { level: 1, height: 0.75 },
  { level: 2, height: 0.53 },
] as const

export function stoneTier(width: number, focal: number, distanceSquared: number, faces = 42) {
  const pixels2 = (width * focal) ** 2 / Math.max(distanceSquared, 1e-6)
  return pixels2 > 115 ** 2 ? 2 : pixels2 > 43 ** 2 && faces < 216 ? 1 : 0
}

// Projected diameter controls the remesh, independently of the size of
// the original Quixel stone. Only three bands have to move. Keep the
// original instance buffers as stable casters for the cached, wide maps.
// The eye, the near shadow and the ray accelerator see the same remesh.
export function stoneDetail(
  batches: T.InstancedMesh[],
  material: T.Material,
  compact: boolean,
  source: NonNullable<ReturnType<typeof availableScans>>,
) {
  const counts = [0, 0, 0, 0]
  const meshes: T.InstancedMesh[] = []
  const extras: T.BufferGeometry[] = []
  function create(shape: T.BufferGeometry, capacity: number) {
    const mesh = new T.InstancedMesh(shape, material, capacity)
    mesh.layers.set(rockLayer)
    mesh.castShadow = mesh.receiveShadow = true
    mesh.instanceMatrix.setUsage(T.DynamicDrawUsage)
    mesh.userData.generators = []
    meshes.push(mesh)
    return mesh
  }
  function copy(src: T.InstancedMesh, target: T.InstancedMesh, i: number) {
    const a = src.instanceMatrix.array,
      b = target.instanceMatrix.array
    const j = target.count++
    for (let k = 0; k < 16; k++) b[16 * j + k] = a[16 * i + k]
    target.userData.generators[j] = src.userData.generators[i]
  }
  function upload(mesh: T.InstancedMesh) {
    mesh.userData.generators.length = mesh.count
    mesh.boundingBox = null
    if (!mesh.count) return
    mesh.instanceMatrix.clearUpdateRanges()
    mesh.instanceMatrix.addUpdateRange(0, 16 * mesh.count)
    mesh.instanceMatrix.needsUpdate = true
  }
  const groups = batches.map((src) => {
    const shape = src.geometry
    const id = shape.getAttribute('scan').getX(0)
    counts[id] += src.count
    src.layers.disable(0)
    src.layers.disable(rockLayer)
    src.layers.enable(rangeLayer)
    const body = create(shape, src.count)
    const widths = new Float32Array(src.count)
    const a = src.instanceMatrix.array
    for (let i = 0; i < src.count; i++) widths[i] = Math.hypot(a[16 * i], a[16 * i + 1], a[16 * i + 2])
    return {
      src,
      id,
      body,
      widths,
      maxWidth: Math.max(...widths),
      faces: shape.index!.count / 3,
      tiers: new Uint8Array(src.count),
      promoted: [] as number[],
    }
  })
  const detail = counts.map((count, id) =>
    count
      ? [2, compact ? 3 : 4].map((tier) => {
          const g = scanShape(id, tier, source)
          extras.push(g)
          return create(g, count)
        })
      : [],
  )
  const previous = new T.Vector3(Infinity, Infinity, Infinity)
  const lastOrigin = previous.clone()
  let scale = -1
  return {
    meshes,
    update(eye: T.Vector3, origin: T.Vector3, focal: number) {
      const moved = !origin.equals(lastOrigin)
      if (!moved && eye.equals(previous) && focal === scale) return false
      previous.copy(eye)
      lastOrigin.copy(origin)
      scale = focal
      const x = eye.x - origin.x,
        y = eye.y - origin.y,
        z = eye.z - origin.z
      let changed = false
      // Over a large survey most groups cannot reach the first threshold.
      // A bounding sphere rejects those groups before looking at any rows.
      for (const group of groups) {
        const { src, body, widths, tiers, faces, promoted } = group
        if (!src.boundingSphere) src.computeBoundingSphere()
        const { center, radius } = src.boundingSphere!
        const range = radius + (group.maxWidth * scale) / 43
        const distant = (center.x - x) ** 2 + (center.y - y) ** 2 + (center.z - z) ** 2 > range * range
        if (distant && !moved && !promoted.length) continue
        const a = src.instanceMatrix.array
        let dirty = moved
        if (distant) {
          tiers.fill(0)
          dirty = true
        } else
          for (let i = 0; i < src.count; i++) {
            const k = i * 16
            const distance = (a[k + 12] - x) ** 2 + (a[k + 13] - y) ** 2 + (a[k + 14] - z) ** 2
            const next = stoneTier(widths[i], scale, distance, faces)
            if (next !== tiers[i]) {
              tiers[i] = next
              dirty = true
            }
          }
        if (!dirty) continue
        changed = true
        body.count = 0
        promoted.length = 0
        for (let i = 0; i < src.count; i++) {
          if (tiers[i]) promoted.push(i)
          else copy(src, body, i)
        }
        // A subset of the original instances fits inside its original
        // bounds. Changing a tier need not rebuild each batch sphere.
        body.boundingSphere = src.boundingSphere
        upload(body)
      }
      if (!changed) return false
      for (const layers of detail) for (const mesh of layers) mesh.count = 0
      for (const { src, id, promoted, tiers } of groups) {
        for (const i of promoted) copy(src, detail[id][tiers[i] - 1], i)
      }
      for (const layers of detail)
        for (const mesh of layers) {
          mesh.boundingSphere = null
          upload(mesh)
        }
      return true
    },
    dispose() {
      for (const mesh of meshes) mesh.dispose()
      for (const shape of extras) shape.dispose()
    },
  }
}
