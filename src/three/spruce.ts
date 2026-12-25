import { materialMap } from './material-sources'
import { partition } from './partition'
import * as T from 'three/webgpu'
import { hash } from '../../packages/engine/src/terrain'
import type { Conifer } from '../../packages/engine/src/woodland'

// A single small branching spray shared by the folds of all the crowns.
// Red stores needle exposure, alpha stores coverage. Both are filtered
// down to sub-pixel footprints, including the shadow and mirror passes.
export function needleSpray() {
  const size = 256
  const data = new Uint8Array(size * size * 4)
  let k = 0
  const rand = () => hash(4419, k++, 137)
  function twig(x: number, y: number, u: number, v: number, r: number, light: number) {
    const length = Math.hypot(u - x, v - y)
    const steps = Math.max(1, Math.ceil(length))
    for (let j = 0; j <= steps; j++) {
      const t = j / steps
      const radius = (1 - 0.56 * t) * r
      const a = x + (u - x) * t,
        b = y + (v - y) * t
      for (let i = Math.floor(a - radius); i <= Math.ceil(a + radius); i++)
        for (let l = Math.floor(b - radius); l <= Math.ceil(b + radius); l++) {
          if (i < 0 || l < 0 || i >= size || l >= size) continue
          const alpha = Math.min(1, radius + 0.65 - Math.hypot(i - a, l - b))
          const offset = 4 * (i + l * size)
          if (alpha <= 0 || alpha * 255 < data[offset + 3]) continue
          data[offset] = Math.min(255, light * (0.81 + 0.36 * t) * (0.92 + rand() * 0.16))
          data[offset + 3] = 255 * alpha
        }
    }
  }
  twig(128, 0, 128, 251, 5.5, 114)
  for (let i = 0; i < 23; i++) {
    const t = (i + rand() * 0.7) / 23
    const s = i % 2 === 0 ? 1 : -1
    const base = 232 * t
    const length = (0.34 + 0.74 * rand()) * (1 - 0.86 * t ** 1.42)
    const dx = s * length * 108,
      dy = length * (53 + rand() * 37)
    const light = 80 + rand() * 92
    twig(128, base, 128 + dx, base + dy, 3.2, light)
    for (let j = 0; j < 14; j++) {
      const u = (j + rand()) / 14
      const x = 128 + u * dx,
        y = base + u * dy
      const sign = j % 2 === 0 ? 1 : -1
      const a = (0.64 + rand() * 0.66) * (1 - 0.72 * u) * (0.33 + length * 0.73)
      const vx = (16 + 19 * sign) * a * s,
        vy = (23 - 16 * sign) * a
      const tone = light + rand() * 63
      twig(x, y, x + vx, y + vy, 1.55, tone)
      for (let l = 0; l < 12; l++) {
        const u = rand()
        const p = x + vx * u,
          q = y + vy * u
        const angle = rand() * 2.75 - 0.63
        const reach = (1.8 + 8 * rand()) * (1 - u * 0.48)
        twig(
          p,
          q,
          p + s * Math.cos(angle) * reach,
          q + Math.sin(angle) * reach,
          0.77,
          tone * (0.56 + 0.83 * rand()),
        )
      }
    }
  }
  const tex = new T.DataTexture(data, size, size)
  tex.generateMipmaps = true
  tex.minFilter = T.LinearMipmapLinearFilter
  tex.magFilter = T.LinearFilter
  tex.needsUpdate = true
  tex.name = 'spruce-spray'
  return materialMap(tex)
}

// A central stem and two hanging folds per bough, lit independently.
function crown(detail: number, seed: number) {
  const positions: number[] = [],
    light: number[] = [],
    uvs: number[] = [],
    indices: number[] = []
  const vertex = (x: number, y: number, z: number, v: number, a = 0.5, b = 0.5) => {
    uvs.push(a, b)
    positions.push(x, y, z)
    return light.push(v) - 1
  }
  const random = (i: number, j: number) => hash(i, j, seed)
  const whorls = detail === 0 ? 23 : detail === 1 ? 9 : 4
  const branches = detail === 0 ? 7 : detail === 1 ? 5 : 4
  const base = 0.095 + random(0, 0) * 0.159
  if (detail < 2) {
    const top = vertex(0, 0.96, 0, -1)
    for (let i = 0; i < 5; i++) {
      const a = (i * 2 * Math.PI) / 5
      vertex(0.068 * Math.sin(a), -0.065, 0.068 * Math.cos(a), -1)
      indices.push(top, i + 1, 1 + ((i + 1) % 5))
    }
  }
  for (let row = 0; row < whorls; row++) {
    const t = row / whorls
    const y = base + (1 - base) * t
    const reach = Math.pow(1 - t, 0.58 + 0.42 * random(0, 12)) * (row === 0 && detail === 0 ? 0.81 : 1)
    const layer = (1 - base) / whorls
    for (let b = 0; b < branches; b++) {
      const k = row * branches + b
      const az = (2 * Math.PI * (b + random(k, 1) * 0.46)) / branches + row * 2.39996
      const dx = Math.sin(az),
        dz = Math.cos(az)
      // Suppressed boughs and overhanging leaders break up each tier.
      const extent = reach * (0.49 + random(k, 2) * 0.85) * (0.87 + random(row, 8) * 0.28)
      const root = y + layer * (random(k, 3) - 0.5) * 0.65
      const drop = extent * (0.062 + 0.109 * random(k, 4))
      const size = extent * (detail === 0 ? 0.57 : 0.71)
      const energy = 0.6 + random(k, 5) * 0.39 + 0.18 * t
      const point = (length: number, side: number, h: number, ao: number) =>
        vertex(
          dx * extent * length + dz * side * size,
          root + h,
          dz * extent * length - dx * side * size,
          ao * energy,
          detail === 2 ? 0.5 : 0.5 + side * 0.5,
          detail === 2 ? 0.5 : length,
        )
      const top = Math.min(1 - root, layer * 1.06)
      const tip = point(0, 0, top, 0.41)
      if (detail === 2) {
        const l = point(0.75, -1, -drop, 0.86),
          r = point(0.73, 1, -drop, 0.99)
        indices.push(tip, l, r)
        continue
      }
      const twig = point(1, 0, -drop * 0.58 + 0.009, 1.07)
      for (const side of [-1, 1]) {
        const inner = point(0, side, top - drop * 0.69, 0.55)
        const outer = point(1, side, -drop * (1.06 + 0.37 * random(k, side + 9)), 0.93)
        indices.push(tip, inner, twig, twig, inner, outer)
      }
    }
  }
  const g = new T.BufferGeometry()
  g.setAttribute('position', new T.Float32BufferAttribute(positions, 3))
  g.setAttribute('skyAccess', new T.Float32BufferAttribute(light, 1))
  g.setAttribute('uv', new T.Float32BufferAttribute(uvs, 2))
  g.setIndex(indices)
  g.computeVertexNormals()
  return g
}

export function spruceBatches(trees: Conifer[], material: T.Material, origin: T.Vector3) {
  const tiles = new Map<string, Conifer[]>()
  for (const tree of trees) {
    const {
      detail,
      center: [x, , z],
    } = tree
    const width = [327, 815, 1960][detail]
    const key = detail + '/' + Math.floor(x / width) + '/' + Math.floor(z / width)
    let tile = tiles.get(key)
    if (!tile) tiles.set(key, (tile = []))
    tile.push(tree)
  }
  const group = new T.Group()
  group.position.copy(origin).negate()
  const transform = new T.Object3D()
  let i = 0
  for (const tile of tiles.values()) {
    // Keep each stand's branching pattern stable as the culling chunks
    // change. All passes share the same vertex and index attributes.
    const tree = crown(tile[0].detail, 3098 + i++)
    for (const batch of partition(tile, [154, 610, 3800][tile[0].detail])) {
      const g = new T.BufferGeometry()
      for (const [name, attribute] of Object.entries(tree.attributes)) g.setAttribute(name, attribute)
      g.setIndex(tree.index)
      const tone = new Float32Array(batch.length)
      g.setAttribute('needleTone', new T.InstancedBufferAttribute(tone, 1))
      const mesh = new T.InstancedMesh(g, material, batch.length)
      batch.forEach(({ center, height, radius, yaw, tone: t }, j) => {
        tone[j] = t
        transform.position.set(...center)
        transform.scale.set(radius, height, radius)
        transform.rotation.set(0, yaw, (t - 0.5) * 0.105)
        transform.updateMatrix()
        mesh.setMatrixAt(j, transform.matrix)
      })
      mesh.name = 'spruce'
      mesh.castShadow = mesh.receiveShadow = true
      // The default union scales a unit sphere by the tree height. A box
      // transformed by each trunk axis also preserves the narrow radial span.
      mesh.computeBoundingBox()
      mesh.boundingSphere = mesh.boundingBox!.getBoundingSphere(new T.Sphere())
      group.add(mesh)
    }
  }
  return {
    group,
    count: trees.length,
    dispose() {
      for (const mesh of group.children)
        if (mesh instanceof T.InstancedMesh) {
          mesh.dispose()
          mesh.geometry.dispose()
        }
    },
  }
}
