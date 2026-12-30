import { add, cross, geometry, mul, sub, unit } from 'everlight-engine/geometry'
import { deriveTangents, type Mesh, type RenderWorld } from '@everlight/rendering/host'

const point = (v: Float32Array, i: number) => [v[i * 3], v[i * 3 + 1], v[i * 3 + 2]]

// Use only posterior faces. Sampling the displayed rump also works with the
// coarser preview sweep, whose triangles lie inside the full-resolution skin.
function rump(body: Mesh) {
  const corners: number[] = []
  for (let j = 0; j < body.indices.length; j += 3) {
    const i = body.indices[j]
    if (body.positions[3 * i + 2] > 0.32 && body.positions[3 * i + 1] > 0.84)
      corners.push(i, body.indices[j + 1], body.indices[j + 2])
  }
  const skin = geometry.create({
    key: body.id,
    positions: Array.from({ length: body.positions.length / 3 }, (_, i) => point(body.positions, i)),
    corners,
  })
  return (x: number, y: number) => {
    const hit = geometry.raycast([x, y, 0.6], [0, 0, -1], skin)
    if (!hit) return
    const normal = unit(
      hit.pointKeys.reduce(
        (v, key, i) => add(v, mul(point(body.normals, Number(key)), hit.anchor.bary[i])),
        [0, 0, 0],
      ),
    )
    return { position: hit.position, normal }
  }
}

// The two sweeps have the same azimuth and density. Cut the hidden end
// of the shaft and continue the brush up to its first exposed ring.
function dock(body: Mesh, shaft: Mesh, brush: Mesh) {
  const width = shaft.indices[1],
    n = width - 1
  const rows = shaft.positions.length / (3 * width) - 1,
    cut = Math.round(rows * 0.18)
  const first = cut * width
  const stem = {
    ...shaft,
    positions: shaft.positions.slice(first * 3),
    normals: shaft.normals.slice(first * 3),
    uvs: shaft.uvs?.slice(first * 2),
    indices: shaft.indices.slice(cut * n * 6).map((i) => i - first),
  }
  const tuft = { ...brush, positions: brush.positions.slice(), normals: brush.normals.slice() }
  const tip = tuft.positions.length / (3 * width) - 1
  const end = rows - cut,
    begin = Math.round(rows * 0.5) - cut
  const surface = rump(body)
  const { positions, normals } = stem
  for (let k = 0; k <= n; k++) {
    const u = (2 * Math.PI * (k % n)) / n
    const x = 0.046 * Math.cos(u),
      y = 0.04 * Math.sin(u)
    const contact = surface(x, 0.976 + y)
    if (!contact || contact.normal[2] <= 0) return
    const { position: d, normal } = contact
    // Arrive tangent to the actual skin. The shaft turns from vertical
    // into a broad attachment, with its entire rim above the swish joint.
    const c = add(d, mul([-x, -y, (x * normal[0] + y * normal[1]) / normal[2]], 0.55))
    const i = begin * width + k,
      a = point(positions, i)
    const b = add(
      a,
      mul(sub(a, point(positions, i - width)), 0.069 / (a[1] - positions[(i - width) * 3 + 1])),
    )
    for (let j = begin + 1; j <= end; j++) {
      const t = (j - begin) / (end - begin),
        s = 1 - t
      positions.set(
        add(
          add(mul(a, s * s * s), mul(b, 3 * s * s * t)),
          add(mul(c, 3 * s * t * t), mul(d, t * t * t)),
        ),
        3 * (j * width + k),
      )
      // Leave clearance for the underside of the bend, with zero slope at
      // both ends so that the attachment and shaft tangents are preserved.
      positions[3 * (j * width + k) + 2] += 0.23 * s * s * t * t
    }
    normals.set(normal, 3 * (end * width + k))
    const start = Math.round(tip * 0.74)
    const from = point(tuft.positions, start * width + k),
      to = point(positions, k)
    for (let j = start + 1; j <= tip; j++) {
      const t = (j - start) / (tip - start)
      tuft.positions.set(add(mul(from, 1 - t), mul(to, t)), 3 * (j * width + k))
    }
    tuft.normals.set(point(normals, k), 3 * (tip * width + k))
  }
  for (const mesh of [stem, tuft]) {
    const { positions: p } = mesh
    for (let j = 1; j < p.length / (3 * width) - 1; j++)
      for (let k = 0; k <= n; k++) {
        const i = j * width + k
        const along = sub(point(p, i + width), point(p, i - width))
        const across = sub(point(p, j * width + ((k + 1) % n)), point(p, j * width + ((k + n - 1) % n)))
        mesh.normals.set(unit(cross(along, across)), 3 * i)
      }
    mesh.tangents = deriveTangents(mesh)
  }
  return [stem, tuft]
}

export function joinTail(world: RenderWorld): RenderWorld {
  const find = (id: string) => world.meshes.find((m) => m.id === id)
  const body = find('barrel_coat'),
    shaft = find('tail_honey'),
    brush = find('tail_tuft')
  if (!body || !shaft || !brush || shaft.indices[1] !== brush.indices[1]) return world
  const pair = dock(body, shaft, brush)
  if (!pair) return world
  const [stem, tuft] = pair
  return { ...world, meshes: world.meshes.map((m) => (m === shaft ? stem : m === brush ? tuft : m)) }
}
