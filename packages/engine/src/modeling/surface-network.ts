import { checkTree, freeze } from '../declarations.js'
import { normalized3 } from '../direction.js'
import { displayTriangles } from './deform-sculpt.js'
import { validateSolid } from './quality.js'
import type { XYZ } from './schema.js'
import type { Solid, SolidFace, CornerUV, ElementKey } from './solid.js'
import { differential, verifySeam } from './surface-differential.js'
import {
  reject,
  surfaceLayout,
  validateOffset,
  surfaceNetworkSchema,
  surfaceOffsetSchema,
  type SurfaceNetwork,
  type SurfaceOffset,
  type SurfaceSide,
} from './surface-layout.js'
import { add, cross, dot, minus } from './topology.js'

/** Offset control points in local metres before subdivision. Each ID is changed once. */
export function offsetSurface(network: SurfaceNetwork, offset: SurfaceOffset): SurfaceNetwork {
  checkTree(network)
  checkTree(offset)
  const input = surfaceNetworkSchema.parse(network)
  surfaceLayout(input)
  return freeze(applySurfaceOffset(input, surfaceOffsetSchema.parse(offset)))
}
export function applySurfaceOffset(network: SurfaceNetwork, offset: SurfaceOffset): SurfaceNetwork {
  if (offset.input !== network.id) reject('selectionOwner', ['input'])
  validateOffset(network, offset)
  const points = { ...network.points }
  for (const [key, w] of Object.entries(offset.weights)) {
    const [x, y, z] = points[key],
      [dx, dy, dz] = offset.delta
    points[key] = [x + w * dx, y + w * dy, z + w * dz]
    if (!points[key].every(Number.isFinite)) reject('precision', ['weights', key])
  }
  return { ...network, id: offset.id, points }
}

function fraction(k: number, n: number) {
  while (n > 1 && k % 2 === 0) {
    k /= 2
    n /= 2
  }
  return k + '/' + n
}

type Sample = { vertex: number; normal: XYZ; uv: CornerUV; parameter: CornerUV; parent?: Sample }
function root(s: Sample): Sample {
  return s.parent ? (s.parent = root(s.parent)) : s
}
function tie(a: Sample, b: Sample) {
  const left = root(a),
    right = root(b)
  if (left === right) return
  left.normal = add(left.normal, right.normal)
  right.parent = left
}

/** Tessellate a bounded bicubic network, sharing positions by seam identity while keeping separate charts. */
export function surfaceNetworkSolid(network: SurfaceNetwork, preview = false): Solid {
  checkTree(network)
  const input = surfaceNetworkSchema.parse(network)
  if (preview) surfaceLayout(input)
  return buildSurface(input, preview)
}
export function buildSurface(network: SurfaceNetwork, preview: boolean): Solid {
  const { indices, sizes, slots } = surfaceLayout(network, preview)
  const surfaces = network.patches.map((p, i) => differential(network.points, p, i))
  const count = (p: number, side: SurfaceSide) => sizes[p][side[0] === 'u' ? 1 : 0]
  network.seams.forEach((s, i) => {
    const a = indices.get(s.a[0])!,
      b = indices.get(s.b[0])!
    verifySeam(network, s, i, a, b, count(a, s.a[1]), surfaces)
  })
  const vertices: XYZ[] = [],
    vertexKeys: ElementKey[] = [],
    faces: SolidFace[] = []
  const positions = new Map<string, number>()
  const samples = network.patches.map((p, i) => {
    const [nu, nv] = sizes[i],
      [u0, v0, u1, v1] = p.uv
    function keyAt(x: number, y: number): ElementKey {
      const vertical = x === 0 || x === nu,
        horizontal = y === 0 || y === nv
      if (vertical && horizontal) return [network.id, 'point', p.net[y === 0 ? 0 : 3][x === 0 ? 0 : 3]]
      if (vertical || horizontal) {
        const side = vertical ? (x === 0 ? 'u0' : 'u1') : y === 0 ? 'v0' : 'v1'
        const slot = slots.get(p.id + '/' + side)
        if (slot) {
          const k = vertical ? y : x,
            n = vertical ? nv : nu
          return [network.id, 'edge', slot.seam.id, fraction(slot.flip ? n - k : k, n)]
        }
      }
      return [network.id, 'patch', p.id, fraction(x, nu), fraction(y, nv)]
    }
    const grid: Sample[] = []
    for (let y = 0; y <= nv; y++)
      for (let x = 0; x <= nu; x++) {
        const u = x / nu,
          v = y / nv
        const { position, normal } = surfaces[i](u, v)
        const key = keyAt(x, y),
          token = JSON.stringify(key)
        let vertex = positions.get(token)
        if (vertex === undefined) {
          vertex = vertices.push(position) - 1
          positions.set(token, vertex)
          vertexKeys.push(key)
        }
        grid.push({ vertex, normal, uv: [u0 + (u1 - u0) * u, v0 + (v1 - v0) * v], parameter: [u, v] })
      }
    return grid
  })
  // A vertex at a multiple junction may have several disconnected smoothing fans.
  const boundary = ([id, side]: [string, SurfaceSide], k: number) => {
    const i = indices.get(id)!,
      [nu, nv] = sizes[i]
    const start = side === 'u1' ? nu : side === 'v1' ? (nu + 1) * nv : 0
    return samples[i][start + k * (side[0] === 'u' ? nu + 1 : 1)]
  }
  for (const s of network.seams) {
    if (s.continuity === 'crease') continue
    const n = count(indices.get(s.a[0])!, s.a[1])
    for (let k = 0; k <= n; k++) tie(boundary(s.a, k), boundary(s.b, s.reverse ? n - k : k))
  }
  network.patches.forEach((p, i) => {
    const grid = samples[i],
      [nu, nv] = sizes[i]
    function triangle(x: number, y: number, side: string, loop: Sample[]) {
      const ids = loop.map((s) => s.vertex),
        [a, b, c] = ids.map((j) => vertices[j])
      const geometric = cross(minus(b, a), minus(c, a))
      const normals = loop.map(
        (s) => normalized3(root(s).normal) ?? reject('derivative', ['patches', i, 'net']),
      )
      if (normals.some((n) => !(dot(n, geometric) > 0)))
        reject('winding', ['patches', i, 'net'], { x, y })
      const uv = loop.map((s) => s.uv)
      const [[ax, ay], [bx, by], [cx, cy]] = uv.map((pair) => pair.map(Math.fround))
      if (!(Math.abs((bx - ax) * (cy - ay) - (by - ay) * (cx - ax)) > 1e-12))
        reject('uv', ['patches', i, 'uv'], { x, y })
      faces.push({
        key: [
          network.id,
          'face',
          p.id,
          [fraction(x, nu), fraction(x + 1, nu)],
          [fraction(y, nv), fraction(y + 1, nv)],
          side,
        ],
        vertices: ids,
        cornerNormals: normals,
        uv,
        material: p.material,
        chart: { source: network.id, patch: p.id, parameters: loop.map((s) => s.parameter) },
      })
    }
    for (let y = 0; y < nv; y++)
      for (let x = 0; x < nu; x++) {
        const a = y * (nu + 1) + x,
          b = a + 1,
          c = b + nu + 1,
          d = c - 1
        triangle(x, y, 'lower', [grid[a], grid[b], grid[c]])
        triangle(x, y, 'upper', [grid[a], grid[c], grid[d]])
      }
  })
  const solid = { vertices, vertexKeys, faces }
  validateSolid(solid, 'surface')
  displayTriangles(solid)
  return freeze(solid)
}
