import * as T from 'three/webgpu'
import { pebbleCover, coverStride, coverRange } from '../engine/cover'
import type { Ground } from '../engine/adaptive'
import type { World } from '../engine/world'
import { surfaceAt, type Boulder } from '../engine/rocks'
import { smooth } from '../engine/time'
import { rockLayer } from './contact'
import { hasScans, scanShape, availableScans } from './scan-pack'
import { basaltGeometry } from './rocks'
import { stoneTier } from './stone-detail'

// The colour pass and the local shadow pass share the same matrices.
// Keep clasts behind the eye too: their shadows may project into view.
// Do not put them in the 8 km cached shadow map or in the pick list.
export function pebbleWindow(world: World, terrain: Ground, material: T.Material) {
  const field = pebbleCover(world, terrain, true)
  if (!field) return
  const src = field.values
  const capacity = src.length / coverStride
  const scanned = hasScans(world) ? availableScans(world) : undefined
  // Split the two measured 12 cm stones by a stable property of each
  // sample. All three reductions of one stone share the same chart.
  const tiers = [0, 2, world.render.rockDetail === 'compact' ? 3 : 4]
  const meshes = Array.from({ length: scanned ? 6 : 1 }, (_, id) => {
    const shape = scanned ? scanShape(id % 2, tiers[id >> 1], scanned) : basaltGeometry(0, true, true)
    const mesh = new T.InstancedMesh(shape, material, capacity)
    mesh.layers.set(rockLayer)
    mesh.visible = false
    mesh.count = 0
    mesh.frustumCulled = false
    mesh.castShadow = mesh.receiveShadow = true
    mesh.raycast = () => {}
    mesh.instanceMatrix.setUsage(T.DynamicDrawUsage)
    return mesh
  })
  const transforms = new Float32Array(16 * capacity)
  const stone = new T.Object3D(),
    up = new T.Vector3(0, 1, 0),
    normal = new T.Vector3()
  const turn = new T.Quaternion()
  const eye = new T.Vector3(Infinity, Infinity, Infinity)
  const limit = coverRange ** 2
  let projection = -1
  function bake(count: number) {
    for (let i = 0; i < count; i++) {
      const k = i * coverStride
      const width = src[k + 3],
        aspect = src[k + 7]
      const height = width * (0.36 + 0.49 * aspect)
      stone.scale.set(width, height, width * (0.84 - 0.31 * aspect))
      stone.rotation.set(0, src[k + 6], 0)
      normal.set(src[k + 4], 1, src[k + 5]).normalize()
      stone.quaternion.premultiply(turn.setFromUnitVectors(up, normal))
      stone.updateMatrix()
      stone.matrix.toArray(transforms, i * 16)
      transforms[i * 16 + 13] = height * 0.085
    }
  }
  return {
    meshes,
    field,
    density: world.terrain.elevation?.piedmont?.pebbles ?? world.terrain.ledges?.pebbles,
    update(position: T.Vector3, origin: T.Vector3, focal: number) {
      if (eye.equals(position) && projection === focal) return false
      projection = focal
      eye.copy(position)
      const { x, y, z } = position
      const old = meshes.some((mesh) => mesh.visible)
      for (const mesh of meshes) mesh.count = 0
      const gap =
        Math.max(Math.abs(x), Math.abs(z)) <= 16000 ? Math.abs(surfaceAt(terrain, x, z) - y) : Infinity
      if (gap >= 48) {
        for (const mesh of meshes) mesh.visible = false
        return old
      }
      if (field.update(x, z)) bake(field.count)
      const altitude = 1 - smooth(32, 48, gap)
      for (let i = 0; i < field.count; i++) {
        const k = i * coverStride
        const px = src[k],
          py = src[k + 1],
          pz = src[k + 2]
        const d = (px - x) ** 2 + (py - y) ** 2 + (pz - z) ** 2
        if (d >= limit) continue
        const scale = altitude * (1 - smooth(49, limit, d))
        if (scale < 0.001) continue
        const index = scanned
          ? (src[k + 7] > 0.48 ? 1 : 0) + 2 * stoneTier(src[k + 3] * scale, focal, d)
          : 0
        const mesh = meshes[index]
        const a = mesh.instanceMatrix.array
        const b = mesh.count++ * 16
        for (let j = 0; j < 12; j++) a[b + j] = transforms[i * 16 + j] * scale
        a[b + 12] = px - origin.x
        a[b + 13] = py - origin.y - transforms[i * 16 + 13] * scale
        a[b + 14] = pz - origin.z
        a[b + 15] = 1
      }
      for (const mesh of meshes) {
        mesh.visible = mesh.count > 0
        if (mesh.visible) {
          mesh.instanceMatrix.clearUpdateRanges()
          mesh.instanceMatrix.addUpdateRange(0, mesh.count * 16)
          mesh.instanceMatrix.needsUpdate = true
        }
      }
      return old || meshes.some((mesh) => mesh.visible)
    },
    dispose() {
      for (const mesh of meshes) {
        mesh.geometry.dispose()
        mesh.dispose()
      }
    },
  }
}

// Shadow texels are wider than many of the clasts. Deposit only their
// diffuse contact term in a single R8 tile. Its origin moves by an integer
// number of texels. The fade ends before a new edge can enter the view.
const span = 20,
  size = 960
type Field = NonNullable<ReturnType<typeof pebbleCover>>
function pebbleImprint(tile: Uint8Array, field: Pick<Field, 'values' | 'count'>, x: number, z: number) {
  const data = field.values,
    px = size / span
  for (let i = 0; i < field.count; i++) {
    const j = i * coverStride
    const u = (data[j] - x) * px + (size - 1) * 0.5,
      v = (data[j + 2] - z) * px + (size - 1) * 0.5
    const width = data[j + 3] * px
    const radius = width * 0.87 + 0.41
    if (u < -radius || v < -radius || u > size + radius || v > size + radius) continue
    const inv = 1 / (radius * radius)
    const base = Math.min(255, width * 125)
    const left = Math.max(0, Math.ceil(u - radius)),
      right = Math.min(size - 1, Math.floor(u + radius))
    const bottom = Math.min(size - 1, Math.floor(v + radius))
    for (let b = Math.max(0, Math.ceil(v - radius)); b <= bottom; b++) {
      const row = 1 - (v - b) * (v - b) * inv
      for (let a = left; a <= right; a++) {
        const q = row - (u - a) * (u - a) * inv
        if (q > 0) tile[b * size + a] = Math.min(255, tile[b * size + a] + Math.round(q * q * base))
      }
    }
  }
}
// A 128 m contact map cannot locate the foot of a hand-sized static
// rock. Stamp the oriented footprint into the same centimetre tile as
// the moving gravel. Larger rocks already have stable coverage.
function stoneImprint(tile: Uint8Array, stones: Boulder[], x: number, z: number) {
  const px = size / span
  for (const { center, scale, yaw } of stones) {
    const width = scale[0]
    if (
      width > 1.5 ||
      Math.abs(center[0] - x) > span * 0.5 + width ||
      Math.abs(center[2] - z) > span * 0.5 + width
    )
      continue
    const u = (center[0] - x) * px + (size - 1) * 0.5
    const v = (center[2] - z) * px + (size - 1) * 0.5
    const a = width * px * 0.79 + 0.42
    const b = scale[2] * px * 0.79 + 0.42
    const c = Math.cos(yaw),
      s = Math.sin(yaw)
    const r = Math.max(a, b)
    for (let j = Math.max(0, Math.ceil(v - r)); j <= Math.min(size - 1, v + r); j++)
      for (let i = Math.max(0, Math.ceil(u - r)); i <= Math.min(size - 1, u + r); i++) {
        const dx = i - u,
          dz = j - v
        const weight = 1 - ((dx * c - dz * s) / a) ** 2 - ((dx * s + dz * c) / b) ** 2
        const k = j * size + i
        if (weight > 0) tile[k] = Math.min(255, tile[k] + Math.round(252 * weight * weight))
      }
  }
}
export function pebbleContacts() {
  const bytes = new Uint8Array(size * size)
  const map = new T.DataTexture(bytes, size, size, T.RedFormat, T.UnsignedByteType)
  map.magFilter = map.minFilter = T.LinearFilter
  map.needsUpdate = true
  const center = new T.Vector2(1e6, 1e6)
  let last: Field | undefined
  let previous: Boulder[] | undefined
  return {
    map,
    center,
    span,
    set(eye: T.Vector3, field?: Field, stones?: Boulder[]) {
      if (!field && !stones?.length) {
        last = undefined
        previous = undefined
        center.set(1e6, 1e6)
        return
      }
      const x = 4 * Math.floor(eye.x / 4) + 2,
        z = 4 * Math.floor(eye.z / 4) + 2
      if (last === field && previous === stones && x === center.x && z === center.y) return
      last = field
      previous = stones
      center.set(x, z)
      bytes.fill(0)
      if (field) pebbleImprint(bytes, field, x, z)
      if (stones) stoneImprint(bytes, stones, x, z)
      map.needsUpdate = true
    },
  }
}
