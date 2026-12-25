import * as T from 'three/webgpu'
import type { Layout } from './packed'
import type { World } from '../../../packages/engine/src/world'
import { belowTerrain, type Ground } from '../../../packages/engine/src/adaptive'
import { surfaceAt } from '../../../packages/engine/src/rocks'

type Scans = NonNullable<NonNullable<World['render']['virtualGeometry']>['scans']>
type Transform = NonNullable<Scans['coastal_cliff_04']>

// The GPU, the fixed proxy and the water solver must agree on the survey
// pivot even when the normalized source cube is offset from that pivot.
export function scanTransform(
  layout: Layout,
  transform: Transform,
  ground: Ground,
  proxy: T.BufferGeometry,
) {
  const { position, yaw, pitch = 0, roll = 0, scale } = transform
  const [x, y, z, extent] = layout.variants[0].domain
  const rad = Math.PI / 180
  const rotation = new T.Quaternion().setFromEuler(
    new T.Euler(pitch * rad, yaw * rad, roll * rad, 'YXZ'),
  )
  const diameter = extent * scale
  const center = new T.Vector3(x, y, z)
    .multiplyScalar(scale)
    .applyQuaternion(rotation)
    .add(new T.Vector3(...position))
  const matrix = new T.Matrix4().compose(center, rotation, new T.Vector3().setScalar(diameter))
  const drop = transform.embed === undefined ? 0 : embedDepth(proxy, matrix, ground, transform.embed)
  center.y -= drop
  matrix.setPosition(center)
  return { matrix, diameter, center, drop }
}

// Page spheres enclose all finer replacements. A fully buried refinement
// can keep its parent indefinitely. Roots still supply shadows and picking.
export function burialTest(matrix: T.Matrix4, ground: Ground) {
  const center = new T.Vector3()
  const scale = matrix.getMaxScaleOnAxis()
  return (x: number, y: number, z: number, r: number) => {
    center.set(x, y, z).applyMatrix4(matrix)
    const radius = (r + 2 / 65535) * scale + 0.01
    return belowTerrain(ground, center.x, center.y, center.z, radius)
  }
}

// Border vertices are locked through simplification. Fit the open cuts
// once per terrain, using the pinned pages only. Rigid translation keeps
// the entire hierarchy and its authored normals in the same local space.
function embedDepth(g: T.BufferGeometry, matrix: T.Matrix4, ground: Ground, margin: number) {
  const p = g.getAttribute('position'),
    index = g.index!.array
  const first = new Map<number, number>()
  const v = new T.Vector3()
  const quant = (x: number) => Math.round((x + 0.5) * 65535)
  const ids = Uint32Array.from({ length: p.count }, (_, i) => {
    v.fromBufferAttribute(p, i)
    const key = (quant(v.x) * 65536 + quant(v.y)) * 65536 + quant(v.z)
    if (!first.has(key)) first.set(key, i)
    return first.get(key)!
  })
  const open = new Set<number>()
  for (let k = 0; k < index.length; k += 3) {
    for (let j = 0; j < 3; j++) {
      const a = ids[index[k + j]],
        b = ids[index[k + ((j + 1) % 3)]]
      if (a !== b && !open.delete(b * p.count + a)) open.add(a * p.count + b)
    }
  }
  let drop = 0
  const a = new T.Vector3(),
    b = new T.Vector3()
  for (const edge of open) {
    a.fromBufferAttribute(p, Math.floor(edge / p.count)).applyMatrix4(matrix)
    b.fromBufferAttribute(p, edge % p.count).applyMatrix4(matrix)
    const steps = Math.min(64, Math.max(2, Math.ceil(a.distanceTo(b) / 0.05)))
    for (let i = 0; i < steps; i++) {
      v.lerpVectors(a, b, i / steps)
      if (Math.max(Math.abs(v.x), Math.abs(v.z)) <= 16000)
        drop = Math.max(drop, v.y + margin - surfaceAt(ground, v.x, v.z))
    }
  }
  return drop
}

// Only decode the permanently resident proxy. Shared corners use the same
// quantization domain as vertex pulling, including the two sides of UV seams.
export function proxyGeometry(layout: Layout, roots: Uint32Array[]) {
  const xyz: number[] = [],
    normals: number[] = [],
    uv: number[] = [],
    faces: number[] = []
  const n = new T.Vector3()
  for (const [i, page] of roots.entries()) {
    const head = layout.pages[layout.roots[i]].children.length + 1
    const offset = xyz.length / 3
    for (let j = head; j < page[0]; j++) {
      const f = page[j]
      faces.push(offset + (f & 1023), offset + ((f >>> 10) & 1023), offset + (f >>> 20))
    }
    for (let j = page[0]; j < page.length; j += 4) {
      xyz.push(
        (page[j] & 65535) / 65535 - 0.5,
        (page[j] >>> 16) / 65535 - 0.5,
        page[j + 1] / 65535 - 0.5,
      )
      const x = ((page[j + 2] & 65535) / 65535) * 2 - 1,
        y = ((page[j + 2] >>> 16) / 65535) * 2 - 1
      const z = 1 - Math.abs(x) - Math.abs(y),
        t = Math.max(0, -z)
      n.set(x + (x >= 0 ? -t : t), y + (y >= 0 ? -t : t), z).normalize()
      normals.push(n.x, n.y, n.z)
      uv.push((page[j + 3] & 65535) / 65535, (page[j + 3] >>> 16) / 65535)
    }
  }
  const g = new T.BufferGeometry()
  g.setAttribute('position', new T.Float32BufferAttribute(xyz, 3))
  g.setAttribute('normal', new T.Float32BufferAttribute(normals, 3))
  g.setAttribute('uv', new T.Float32BufferAttribute(uv, 2))
  g.setIndex(faces)
  return g
}
