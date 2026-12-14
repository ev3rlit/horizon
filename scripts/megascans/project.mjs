import { IcosahedronGeometry, Vector3 } from 'three'
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js'
import { MeshoptSimplifier as simplify } from 'three/addons/libs/meshopt_simplifier.module.js'
import { buildTree, treeRay } from '../../src/three/trace/tree.ts'
import { byte } from './source.mjs'

// Reproject a scan once, from outside in, onto an equal-area spherical
// chart. Every reduction samples the same high-frequency normal at the
// same direction, with no dependence on surviving UV islands or triangle
// tangents. The singularity is under the ground, at the south pole.
function survey({ shape, extent }) {
  const { position: p, normal: n, uv } = shape.attributes
  const pivot = shape.boundingBox.getCenter(new Vector3())
  pivot.y -= extent[1] * 0.12
  const count = p.count
  const v = new Float32Array(4 * count)
  const f = new Uint32Array(4 * (count / 3))
  const tangents = new Float32Array(count * 2)
  const pa = new Vector3(),
    U = new Vector3(),
    V = new Vector3()
  const tangent = new Vector3()
  for (let k = 0; k < count; k += 3) {
    const j = k / 3
    f[j * 4 + 3] = j
    for (let u = k; u < k + 3; u++) {
      v[4 * u] = (p.getX(u) - pivot.x) / extent[0]
      v[4 * u + 1] = (p.getY(u) - pivot.y) / extent[1]
      v[4 * u + 2] = (p.getZ(u) - pivot.z) / extent[2]
      f[4 * j + u - k] = u
    }
    pa.fromBufferAttribute(p, k)
    U.fromBufferAttribute(p, k + 1).sub(pa)
    V.fromBufferAttribute(p, k + 2).sub(pa)
    const a = uv.getX(k + 1) - uv.getX(k),
      b = uv.getY(k + 1) - uv.getY(k)
    const c = uv.getX(k + 2) - uv.getX(k),
      d = uv.getY(k + 2) - uv.getY(k)
    const sign = Math.sign(a * d - b * c) || 1
    tangent
      .copy(U)
      .multiplyScalar(d)
      .addScaledVector(V, -b)
      .multiplyScalar(sign)
      .normalize()
      .toArray(tangents, j * 6)
    tangent
      .copy(V)
      .multiplyScalar(a)
      .addScaledVector(U, -c)
      .multiplyScalar(sign)
      .normalize()
      .toArray(tangents, j * 6 + 3)
  }
  const hit = treeRay(buildTree(v, f))
  const local = new Vector3(),
    t = new Vector3(),
    b = new Vector3(),
    world = new Vector3(),
    scale = new Vector3(...extent)
  const lerp = (a, k, u, w) => a[k] * (1 - u - w) + a[k + 3] * u + a[k + 6] * w
  return (x, y, z, src, dst, i) => {
    const { face, distance, u, v: w } = hit(x, y, z, -x, -y, -z, 1)
    if (face < 0) return 0
    const j = f[4 * face + 3],
      k = j * 3
    const s = uv.getX(k) * (1 - u - w) + uv.getX(k + 1) * u + uv.getX(k + 2) * w
    const h = uv.getY(k) * (1 - u - w) + uv.getY(k + 1) * u + uv.getY(k + 2) * w
    const px = Math.max(0, Math.min(src.side - 1, Math.floor(s * src.side)))
    const py = Math.max(0, Math.min(src.side - 1, Math.floor((1 - h) * src.side)))
    const index = 3 * (px + py * src.side)
    local
      .set(lerp(n.array, k * 3, u, w), lerp(n.array, k * 3 + 1, u, w), lerp(n.array, k * 3 + 2, u, w))
      .normalize()
    t.fromArray(tangents, j * 6)
    t.addScaledVector(local, -local.dot(t)).normalize()
    b.crossVectors(local, t)
    if (b.x * tangents[j * 6 + 3] + b.y * tangents[j * 6 + 4] + b.z * tangents[j * 6 + 5] < 0) b.negate()
    // Apply the tangent normal in physical space. Undo normalization
    // of the axes by inverse transpose before storing the object normal.
    world
      .copy(local)
      .multiplyScalar(src.normal[index + 2] - 127.5)
      .addScaledVector(t, src.normal[index] - 127.5)
      .addScaledVector(b, src.normal[index + 1] - 127.5)
      .multiply(scale)
      .normalize()
    if (world.x * x + world.y * y + world.z * z < 0) world.copy(local).multiply(scale).normalize()
    dst.normal[i * 3] = byte(127.5 * (world.x + 1))
    dst.normal[i * 3 + 1] = byte(127.5 * (world.y + 1))
    dst.normal[i * 3 + 2] = byte(127.5 * (world.z + 1))
    for (let axis = 0; axis < 3; axis++) {
      dst.base[i * 3 + axis] = src.base[index + axis]
      dst.properties[i * 3 + axis] = src.properties[index + axis]
    }
    return 1 - distance
  }
}

function shell(height, side) {
  const base = new IcosahedronGeometry(1, 30)
  base.deleteAttribute('uv')
  base.deleteAttribute('normal')
  const welded = mergeVertices(base)
  const p = welded.getAttribute('position')
  const radius = (x, y, z) => {
    if (y < -0.76) return 0.37
    const factor = (0.48 * side) / Math.sqrt(2 * (1 + y))
    const u = Math.floor(x * factor + side / 2),
      v = Math.floor(z * factor + side / 2)
    let sum = 0
    for (let j = v - 1; j <= v + 1; j++) for (let i = u - 1; i <= u + 1; i++) sum += height[j * side + i]
    const t = Math.min(1, Math.max(0, (y + 0.76) / 0.56))
    return Math.min(0.812, 0.37 * (1 - t) + Math.max(0.17, sum / 9) * t)
  }
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i),
      y = p.getY(i),
      z = p.getZ(i)
    const r = radius(x, y, z)
    p.setXYZ(i, x * r, y * r, z * r)
  }
  const triangles = new Uint32Array(welded.index.array)
  return (target) => {
    const [indices] = simplify.simplify(triangles, p.array, 3, 3 * target, 1, ['Regularize'])
    const [map, count] = simplify.compactMesh(indices)
    const points = new Array(3 * count)
    for (let i = 0; i < map.length; i++)
      if (map[i] < count) {
        for (let k = 0; k < 3; k++) points[3 * map[i] + k] = Math.round(p.array[i * 3 + k] * 32767)
      }
    return { positions: points, indices: Array.from(indices) }
  }
}

export async function project(source, side) {
  await simplify.ready
  const trace = survey(source)
  const tile = () => Buffer.alloc(3 * side * side)
  const dst = { base: tile(), normal: tile(), properties: tile() }
  const r = new Float32Array(side * side),
    queue = new Uint32Array(side * side)
  let count = 0,
    seats = 0,
    missing = 0
  for (let j = 0, idx = 0; j < side; j++)
    for (let i = 0; i < side; i++, idx++) {
      const u = ((i + 0.5) / side - 0.5) / 0.48
      const v = ((j + 0.5) / side - 0.5) / 0.48
      const w = u * u + v * v
      if (w >= 1) continue
      const a = 2 * Math.sqrt(1 - w)
      const y = 1 - 2 * w
      r[idx] = trace(u * a, y, v * a, source, dst, idx)
      if (r[idx] > 0) queue[count++] = idx
      if (y >= 0) {
        seats++
        if (!r[idx]) missing++
      }
    }
  if (count === 0 || missing / seats > 0.15) throw Error('상부 반구 투영 누락 ' + missing + '/' + seats)
  // Fill UV gutters and any holes below the scanned footprint. Never
  // introduce black texels into a mip, even for an open-bottom scan.
  const spread = (i, j) => {
    if (r[j]) return
    r[j] = r[i]
    for (let k = 0; k < 3; k++) {
      dst.base[3 * j + k] = dst.base[3 * i + k]
      dst.normal[3 * j + k] = dst.normal[3 * i + k]
      dst.properties[3 * j + k] = dst.properties[3 * i + k]
    }
    queue[count++] = j
  }
  for (let k = 0; k < count; k++) {
    const i = queue[k]
    if (i >= side) spread(i, i - side)
    if (i < r.length - side) spread(i, i + side)
    if (i % side) spread(i, i - 1)
    if (i % side < side - 1) spread(i, i + 1)
  }
  const reduce = shell(r, side)
  const lods = [42, 96, 216, 552, 1250].map(reduce)
  return { ...dst, lods, missing: missing / seats }
}
