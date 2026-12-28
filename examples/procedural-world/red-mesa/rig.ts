/** Bind the locked TALUS v5 source roles to the moving suspension, axles and chassis.
 * @module
 */
import { projectElement, type ModelArtifact, type ArtifactMesh } from 'everlight-engine/modeling'
import { EngineFault, issue } from 'everlight-engine/result'
import {
  modelWorld,
  axisRotation,
  multiplyQuaternions as mul,
  rotate,
  normalizeQuaternion,
  type Instance,
  type RenderWorld,
  type Mesh,
  type Quaternion,
  type Vec3,
} from '@everlight/rendering/host'
import type { DriveState, Chassis } from '@everlight/procedural-world/runtime'
import { paint } from '../../procedural-modeling/rally/paint'
import { base } from '../../procedural-modeling/rally/parts'

const sites = ['FrontL', 'FrontR', 'RearL', 'RearR']
const xAxis: Vec3 = [1, 0, 0],
  yAxis: Vec3 = [0, 1, 0],
  zAxis: Vec3 = [0, 0, 1]
const identity: Quaternion = [0, 0, 0, 1]
const plus = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
const minus = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
function align(v: Vec3): Quaternion {
  const length = Math.hypot(...v)
  if (length < 1e-6) throw new EngineFault(issue('pw.role', { path: ['link'] }))
  return length + v[0] < 1e-8 ? [0, 1, 0, 0] : normalizeQuaternion([0, -v[2], v[1], length + v[0]])
}
function missing(id: string): never {
  throw new EngineFault(issue('pw.role', { path: ['instances', id] }))
}
function dimensions(a: ModelArtifact): Chassis {
  const hubs = sites.map(
    (k) => a.instances.find((i) => i.id === 'wheel_rubber' + k)?.matrix ?? missing(k),
  )
  const { 9: halfTrack, 10: radius, 11: frontZ } = hubs[1],
    rearZ = hubs[3][11]
  if (!(halfTrack > 0 && radius > 0 && frontZ < rearZ)) missing('dimensions')
  for (const [i, h] of hubs.entries())
    if (h[9] !== halfTrack * (i % 2 ? 1 : -1) || h[10] !== radius || h[11] !== (i < 2 ? frontZ : rearZ))
      missing(sites[i])
  let halfWidth = 0,
    nose = 0,
    tail = 0
  for (const { matrix: m, mesh } of a.instances) {
    const p = mesh.positions
    for (let j = 0; j < p.length; j += 3) {
      const x = m[0] * p[j] + m[3] * p[j + 1] + m[6] * p[j + 2] + m[9],
        z = m[2] * p[j] + m[5] * p[j + 1] + m[8] * p[j + 2] + m[11]
      halfWidth = Math.max(halfWidth, Math.abs(x))
      nose = Math.max(nose, -z)
      tail = Math.max(tail, z)
    }
  }
  return { halfTrack, radius, frontZ, rearZ, halfWidth, nose, tail }
}

type Link = { body: Vec3; hub: Vec3 }
type Role = 'body' | 'spin' | 'caliper' | 'link'
type Part = { role: Role; link?: Link; source: number[]; name: string }
function partition(mesh: ArtifactMesh, d: Chassis): Part[] {
  const groups = new Map<string, Part>()
  for (let i = 0; i < mesh.indices.length / 3; i++) {
    const info = projectElement(mesh, i)
    if (!info || info.key.at(-3) !== 'runninggear.json') missing(mesh.id)
    const key = info!.key,
      op = key.at(-1),
      name = key.join('_')
    // Repeated rotor markings move together even though each has an independent origin.
    const id = mesh.id === 'axle_dark' ? String(op) : name
    let part = groups.get(id)
    if (!part) {
      let role: Role = 'link',
        link: Link | undefined
      if (mesh.id === 'axle_dark' && key.at(-2) === 'form_axle') {
        if (op === 9) role = 'spin'
        else if (op === 12) role = 'caliper'
        else if (op === 2) link = { body: [-d.halfTrack, 0, 0], hub: [0, 0, 0] }
        else missing(mesh.id)
      } else if (key.at(-2) === 'form_suspension') {
        const end = 0.437 - d.halfTrack,
          side = key[0] === 0 ? -1 : 1
        if (op === 12) link = { body: [end, -0.028, side * 0.185], hub: [-0.092, -0.086, 0] }
        else if (op === 13) link = { body: [end, 0.112, side * 0.128], hub: [-0.099, 0.088, 0] }
        else if (op === 14 || op === 15) {
          // The steel damper's outer bounds include the tube radius.
          let lo = Infinity,
            hi = -Infinity,
            top = -Infinity
          const v = mesh.positions
          for (let j = 0; j < v.length; j += 3) {
            lo = Math.min(lo, v[j])
            hi = Math.max(hi, v[j])
            top = Math.max(top, v[j + 1])
          }
          const x = (lo + hi) / 2
          link = { body: [x - 0.0165, top, 0], hub: [x + 0.0165, op === 14 ? -0.057 : -0.05, 0] }
        } else missing(mesh.id)
      } else missing(mesh.id)
      part = { name: id, role, link, source: [] }
      groups.set(id, part)
    }
    part.source.push(i)
  }
  if (
    (mesh.id === 'axle_dark' && groups.size !== 3) ||
    (mesh.id === 'suspension_dark' && groups.size !== 4)
  )
    missing(mesh.id)
  return [...groups.values()]
}
// Change the local frame once. Stretching local X then changes only link length,
// and never changes the transverse size of a joint or the coil wire in that plane.
function cut(mesh: Mesh, part: Part): Mesh {
  const indices = new Uint32Array(part.source.length * 3)
  part.source.forEach((k, j) => indices.set(mesh.indices.subarray(k * 3, k * 3 + 3), j * 3))
  const id = mesh.id + '/' + part.name
  if (!part.link) return { ...mesh, id, indices }
  const { body, hub } = part.link
  const [x, y, z, w] = align(minus(hub, body)),
    q: Quaternion = [-x, -y, -z, w]
  const positions = mesh.positions.slice(),
    normals = mesh.normals.slice(),
    tangents = mesh.tangents?.slice()
  for (let i = 0; i < positions.length; i += 3) {
    positions.set(rotate(q, minus([positions[i], positions[i + 1], positions[i + 2]], body)), i)
    normals.set(rotate(q, [normals[i], normals[i + 1], normals[i + 2]]), i)
    const j = (i / 3) * 4
    if (tangents) tangents.set(rotate(q, [tangents[j], tangents[j + 1], tangents[j + 2]]), j)
  }
  return { ...mesh, id, indices, positions, normals, tangents }
}

/** Split mixed motion roles without losing the original triangle correspondence. */
export function makeRig(artifact: ModelArtifact, matte: boolean) {
  const chassis = dimensions(artifact)
  const original = modelWorld(artifact, {
    id: 'talus',
    paint: (item) => {
      if (matte && item.material === 'body')
        return { program: 'standard', metallic: 0, baseColor: [0.4, 0.4, 0.4, 1], roughness: 0.71 }
      const finish = paint(item, base)
      return finish.program === 'glass' ? { ...finish, program: 'pane' } : finish
    },
  })
  const geometry = new Map(artifact.meshes.map((m) => [m.id, m]))
  const splits = new Map<string, Part[]>(),
    meshes: Mesh[] = []
  for (const mesh of original.meshes) {
    if (mesh.id === 'axle_dark' || mesh.id.startsWith('suspension_')) {
      const parts = partition(geometry.get(mesh.id) ?? missing(mesh.id), chassis)
      for (const p of parts) meshes.push(cut(mesh, p))
      splits.set(mesh.id, parts)
    } else meshes.push(mesh)
  }
  type Binding = {
    site: number
    key: string
    role: Role
    link?: Link
    source?: number[]
    instance: Instance
  }
  const bindings = original.instances.flatMap<Binding>((instance) => {
    const site = sites.findIndex((k) => instance.id.endsWith(k))
    const parts = splits.get(instance.mesh)
    const key = instance.id
    if (parts)
      return parts.map((part) => ({
        site,
        key,
        role: part.role,
        link: part.link,
        source: part.source,
        instance: { ...instance, id: key + '/' + part.name, mesh: instance.mesh + '/' + part.name },
      }))
    const role: Role =
      instance.mesh.startsWith('wheel_') || ['axle_ink', 'axle_rotor'].includes(instance.mesh)
        ? 'spin'
        : instance.mesh === 'axle_caliper'
          ? 'caliper'
          : 'body'
    return [{ site, key, role, instance, link: undefined, source: undefined }]
  })
  for (const b of bindings) if (b.role !== 'body' && b.site < 0) missing(b.key)
  function pose(s: DriveState): readonly Instance[] {
    const yaw = axisRotation(yAxis, -s.yawRad)
    const body = mul(yaw, mul(axisRotation(xAxis, s.body.pitch), axisRotation(zAxis, s.body.roll)))
    const mount = (v: Vec3) => plus(s.carOrigin, rotate(body, v))
    const hubs = s.contacts.map((w, i) => {
      const turn = mul(yaw, axisRotation(yAxis, -w.steerRad))
      return {
        position: [w.x, w.hubY, w.z] as Vec3,
        turn,
        spin: mul(turn, axisRotation(xAxis, s.wheelPhase[i])),
      }
    })
    return bindings.map(({ site, instance: a, role, link }) => {
      if (role === 'body')
        return { ...a, position: mount(a.position), rotation: mul(body, a.rotation ?? identity) }
      const h = hubs[site]
      if (link) {
        const side = site % 2 ? 1 : -1
        const mirror = (v: Vec3): Vec3 => [side * v[0], v[1], v[2]]
        const start = mount(plus(a.position, mirror(link.body)))
        const end = plus(h.position, rotate(yaw, mirror(link.hub)))
        const diff = minus(end, start),
          length = Math.hypot(...minus(link.hub, link.body))
        const local = mirror(rotate(axisRotation(yAxis, s.yawRad), diff))
        const [x, y, z, w] = align(local)
        return {
          ...a,
          position: start,
          rotation: mul(yaw, [x, side * y, side * z, w]),
          scale: [(side * Math.hypot(...diff)) / length, 1, 1] as Vec3,
        }
      }
      return {
        ...a,
        position: h.position,
        rotation: mul(role === 'spin' ? h.spin : h.turn, a.rotation ?? identity),
      }
    })
  }
  const world: RenderWorld = { ...original, meshes, instances: bindings.map((b) => b.instance) }
  const byId = new Map(bindings.map((b) => [b.instance.id, b]))
  return {
    chassis,
    world,
    pose,
    origin: (id: string, triangle: number) => {
      const b = byId.get(id)
      if (!b) return
      const t = b.source ? b.source[triangle] : triangle
      const source = artifact.instances.find((i) => i.id === b.key)
      if (source && Number.isSafeInteger(t) && t >= 0 && t < source.mesh.indices.length / 3)
        return { instance: b.key, triangle: t, element: projectElement(source.mesh, t) }
    },
  }
}
