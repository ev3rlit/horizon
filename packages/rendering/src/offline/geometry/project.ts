import { add, subtract, cross, dot, rotate, normalizeQuaternion, scaleVector } from '../../scene/math'
import type { Mesh, RenderWorld, Vec3 } from '../../scene/types'
import type { RenderScene } from '../../host/types'
import { fail } from '../../ir/fault'
import { createScenePack } from '../../scene/pack'
import { factors, times, vertex } from './displace'

const stride = 24
// A triangle setup record contains no per-pixel test, visibility or sampled depth.
// The host clips the candidate's bounding box using the original double transforms.
function collector(width: number, height: number, step: number, near: number) {
  let data = new Float32Array(1024 * stride),
    count = 0
  const scratch: number[] = []
  function triangle(
    a: Vec3,
    b: Vec3,
    c: Vec3,
    mesh: Mesh,
    offset: number,
    slot: number,
    both: boolean,
    sign: number,
  ) {
    if (Math.max(a[2], b[2], c[2]) < near) return
    const ab = subtract(b, a),
      ac = subtract(c, a)
    const normal = cross(ab, ac),
      det = dot(a, normal)
    if (!det || (!both && sign * det <= 0)) return
    const inv = 1 / det
    // Homogeneous edge functions yield barycentric weights divided by camera Z.
    let x0 = width,
      x1 = 0,
      y0 = height,
      y1 = 0
    function project(p: Vec3) {
      const x = width / 2 + p[0] / (step * p[2]),
        y = height / 2 - p[1] / (step * p[2])
      x0 = Math.min(x0, x)
      x1 = Math.max(x1, x)
      y0 = Math.min(y0, y)
      y1 = Math.max(y1, y)
    }
    function side(u: Vec3, v: Vec3) {
      if (u[2] >= near) project(u)
      if (u[2] >= near !== v[2] >= near)
        project(add(u, scaleVector(subtract(v, u), (near - u[2]) / (v[2] - u[2]))))
    }
    side(a, b)
    side(b, c)
    side(c, a)
    x0 = Math.max(0, Math.ceil(x0 - 0.5000001))
    y0 = Math.max(0, Math.ceil(y0 - 0.5000001))
    x1 = Math.min(width, Math.floor(x1 + 0.5000001))
    y1 = Math.min(height, Math.floor(y1 + 0.5000001))
    if (x1 <= x0 || y1 <= y0) return
    const dx = (x0 + x1 - width) * 0.5 * step,
      dy = (height - y0 - y1) * 0.5 * step
    const edges = [cross(b, c), cross(c, a), cross(a, b)]
    // Coefficients are anchored at the rectangle centre, not the screen origin.
    for (let i = 0; i < 3; i++) {
      const p = edges[i]
      scratch[3 * i] = p[0] * step * inv
      scratch[3 * i + 1] = -p[1] * step * inv
      scratch[3 * i + 2] = (p[0] * dx + p[1] * dy + p[2]) * inv
    }
    if (count === data.length / stride) {
      if (count >= 1048576)
        fail('budget.triangles', ['observation'], 'Split the observation into smaller tiles')
      const next = new Float32Array(data.length * 2)
      next.set(data)
      data = next
    }
    const at = count++ * stride
    data[at] = x0
    data[at + 1] = y0
    data[at + 2] = x1
    data[at + 3] = y1
    for (let j = 0; j < 3; j++) {
      data[at + 4 + j] = scratch[j]
      data[at + 8 + j] = scratch[3 + j]
      data[at + 12 + j] = scratch[6 + j]
      const st = mesh.uvs
      if (st) {
        const p = mesh.indices[offset] * 2,
          q = mesh.indices[offset + 1] * 2,
          r = mesh.indices[offset + 2] * 2
        for (let k = 0; k < 2; k++)
          data[at + 16 + k * 4 + j] =
            st[p + k] * scratch[j] + st[q + k] * scratch[3 + j] + st[r + k] * scratch[6 + j]
      }
    }
    data[at + 7] = slot
    data[at + 11] = sign * det > 0 ? 1 : 0
    data[at + 15] = normal[0] * step * inv
    data[at + 19] = -normal[1] * step * inv
    data[at + 23] = (normal[0] * dx + normal[1] * dy + normal[2]) * inv
  }
  return { triangle, count: () => count, bytes: () => data.subarray(0, count * stride) }
}

export function projectTriangles(scene: RenderScene & { size: readonly [number, number] }) {
  const {
    camera,
    world,
    size: [width, height],
  } = scene
  if (
    camera.projection === 'orthographic' ||
    scene.scale?.some((v) => v !== 1) ||
    world.deformations ||
    world.virtualGeometry
  )
    fail('op.unsupported', ['observation'], 'Expected a fixed perspective triangle cut at native size')
  const pack = createScenePack()
  pack.sync(world, {}, 0)
  const groups = new Map<string, RenderWorld['instances'][number][]>()
  const programs = new Map(scene.document.materials.map((m) => [m.id, m]))
  const surfaces = new Map(world.surfaces.map((s) => [s.id, s]))
  const meshes = new Map(world.meshes.map((m) => [m.id, m]))
  const [x, y, z, w] = camera.rotation
  const inverse = [-x, -y, -z, w] as const
  const sink = collector(width, height, (2 * Math.tan(camera.fov / 2)) / height, camera.near)
  for (const i of world.instances) {
    const s = surfaces.get(i.surface)!
    if (!programs.get(s.program)?.sets.includes('opaque')) continue
    let group = groups.get(s.program)
    if (!group) groups.set(s.program, (group = []))
    group.push(i)
  }
  const draws = new Uint32Array(5 * pack.count('draws')),
    ranges = new Uint32Array(pack.count('draws'))
  for (const [program, objects] of groups) {
    const { first, count } = pack.records(program)
    if (!count) continue
    ranges[first] = sink.count()
    for (const o of objects) {
      const slot = pack.slotOf(o.id)!
      const mesh = meshes.get(o.mesh)!
      const q = normalizeQuaternion(o.rotation ?? [0, 0, 0, 1]),
        scale = factors(o)
      const positions: Vec3[] = []
      const origin = subtract(o.position, camera.position)
      for (let j = 0; j < mesh.positions.length / 3; j++) {
        const relative = add(origin, rotate(q, times(vertex(mesh.positions, j), scale)))
        const [a, b, c] = rotate(inverse, relative)
        positions.push([a, b, -c])
      }
      const sign = Math.sign(scale[0] * scale[1] * scale[2])
      const both = !!programs.get(program)?.doubleSided
      for (let j = 0; j < mesh.indices.length; j += 3) {
        const [a, b, c] = [mesh.indices[j], mesh.indices[j + 1], mesh.indices[j + 2]]
        sink.triangle(positions[a], positions[b], positions[c], mesh, j, slot, both, sign)
      }
    }
    draws[5 * first] = 6
    draws[5 * first + 1] = sink.count() - ranges[first]
  }
  return { draws, ranges, planes: sink.bytes(), count: sink.count() }
}
