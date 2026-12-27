/** Per-view deformation history. The regular mesh is always the checked CPU
 * surface for bounds, directions, picking and CPU rendering. */
import { fault } from '../ir/fault'
import { EngineFault, issue } from '../engine'
import { indexedMesh, layoutOf, pinDeformations } from './indexed-deformation'
import type { HostContext } from '../host/types'
import type { Mesh, RenderWorld, Instance } from './types'
import { compose, transform } from './math'
import type { ScenePack } from './pack'
import { validateWorld } from './validate'

type Rows = readonly (readonly number[])[]
type Version = number | string
export type DeformationSample = Readonly<{
  key: string
  revision: Version
  topology: Version
  positions: Rows
  corners: readonly number[]
  normals?: Rows
  tangents?: Rows
  uv?: Rows
  winding?: readonly number[]
}>
export type VertexDeformation = Readonly<{
  positions: Rows
  /** Bind-space corner directions after morphing, before the affine skin. */
  normals?: Rows
  tangents?: Rows
  /** Column-major current joint * inverse bind matrices, in palette order. */
  palette: Rows
  table: { offsets: readonly number[]; joints: readonly number[]; values: readonly number[] }
  morphs?: readonly { positions?: Rows; weight: number }[]
}>
export type DeformationRow = Readonly<{
  instance: string
  /** Share render vertices only when the source point and all corner channels agree. */
  layout?: 'indexed'
  generation: number
  mappingRevision: Version
  skeleton?: string
  bindingRevision?: Version
  sample: DeformationSample
  vertex?: VertexDeformation
}>
export type Deformations = Readonly<{
  scope: string
  generation: number
  tick: number
  at: number
  instances: readonly DeformationRow[]
  path?: 'auto' | 'cpu' | 'vertex'
  maxBytes?: number
}>

const invalid = (message: string): never => {
  throw fault('deformation', ['deformations'], message)
}
function renderMesh(id: string, s: DeformationSample): Mesh {
  const { corners, normals, tangents, uv, winding } = s
  if (!normals || normals.length !== corners.length)
    throw fault('deformation', ['deformations', id], 'Provide a final normal at every corner.')
  if (
    !s.key ||
    !s.positions.length ||
    s.positions.some((p) => p.length !== 3 || !p.every(Number.isFinite)) ||
    corners.some((i) => !Number.isInteger(i) || i < 0 || i >= s.positions.length) ||
    normals.some((n) => n.length !== 3 || !(Math.hypot(...n) > 1e-12)) ||
    tangents?.some(
      (t) => t.length !== 4 || Math.abs(t[3]) !== 1 || !(Math.hypot(t[0], t[1], t[2]) > 1e-12),
    ) ||
    (winding && (winding.length !== corners.length / 3 || winding.some((w) => Math.abs(w) !== 1)))
  )
    invalid('Invalid source point, corner or direction.')
  const indices = Uint32Array.from(corners, (_, i) => {
    const reverse = winding?.[Math.floor(i / 3)] === -1
    return reverse && i % 3 ? i + (i % 3 === 1 ? 1 : -1) : i
  })
  return {
    id,
    positions: Float32Array.from(corners.flatMap((i) => s.positions[i])),
    normals: Float32Array.from(normals.flat()),
    tangents: tangents && Float32Array.from(tangents.flat()),
    uvs: uv && Float32Array.from(uv.flat()),
    indices,
  }
}

function supported(v: VertexDeformation) {
  return (
    v.palette.length <= 512 &&
    (v.morphs?.length ?? 0) <= 4 &&
    v.positions.every((_, i) => v.table.offsets[i + 1] - v.table.offsets[i] <= 4)
  )
}
function checkVertex(v: VertexDeformation, s: DeformationSample) {
  const { table: t, palette } = v
  if (
    (v.normals &&
      (v.normals.length !== s.corners.length ||
        v.normals.some((n) => n.length !== 3 || !(Math.hypot(...n) > 1e-12)))) ||
    (v.tangents &&
      (!v.normals ||
        v.tangents.length !== s.corners.length ||
        v.tangents.some((t) => t.length !== 4 || Math.abs(t[3]) !== 1))) ||
    v.positions.length !== s.positions.length ||
    t.offsets.length !== v.positions.length + 1 ||
    t.offsets[0] !== 0 ||
    t.offsets.at(-1) !== t.joints.length ||
    t.joints.length !== t.values.length ||
    palette.some(
      (m) => m.length !== 16 || !m.every(Number.isFinite) || m[3] || m[7] || m[11] || m[15] !== 1,
    )
  )
    invalid('Malformed palette or weight table.')
  v.positions.forEach((point, i) => {
    if (
      point.length !== 3 ||
      !point.every(Number.isFinite) ||
      !Number.isInteger(t.offsets[i + 1]) ||
      t.offsets[i + 1] <= t.offsets[i] ||
      t.offsets[i + 1] > t.values.length
    )
      invalid('Invalid influence range.')
    const p = [...point]
    for (const m of v.morphs ?? [])
      if (m.positions) {
        if (m.positions.length !== v.positions.length || m.positions[i].length !== 3)
          invalid('Invalid morph shape.')
        for (let c = 0; c < 3; c++) p[c] += m.weight * m.positions[i][c]
      }
    const linear = Array<number>(9).fill(0)
    const sum = [0, 0, 0],
      used = new Set<number>()
    let total = 0
    for (let j = t.offsets[i]; j < t.offsets[i + 1]; j++) {
      const joint = t.joints[j],
        w = t.values[j]
      if (!Number.isInteger(joint) || !palette[joint] || !(w > 0) || used.has(joint))
        invalid('Invalid influence.')
      used.add(joint)
      total += w
      for (let c = 0; c < 9; c++) linear[c] += palette[joint][Math.floor(c / 3) * 4 + (c % 3)] * w
      const q = transform(palette[joint], [p[0], p[1], p[2], 1])
      for (let c = 0; c < 3; c++) sum[c] += q[c] * w
    }
    const scale = Math.max(...linear.map(Math.abs))
    const [a, b, c, d, e, f, g, h, k] = linear.map((x) => x / scale)
    if (!scale || Math.abs(a * (e * k - h * f) - b * (d * k - f * g) + c * (d * h - e * g)) <= 1e-10)
      throw new EngineFault(issue('animation.singular', { path: ['deformations', i] }))
    if (
      Math.abs(total - 1) > 1e-6 ||
      sum.some((x, c) => !Number.isFinite(x) || Math.abs(x - s.positions[i][c]) > 1e-5)
    )
      invalid('Vertex inputs differ from the checked CPU surface.')
  })
}

/** Assemble corners only for rendering. Each instance receives a separate mesh
 * range, even when two placements started with the same model. */
export function deformWorld(world: RenderWorld, table: Deformations): RenderWorld {
  if (
    !table.scope ||
    (table.path !== undefined && !['cpu', 'auto', 'vertex'].includes(table.path)) ||
    (table.maxBytes !== undefined && (!Number.isSafeInteger(table.maxBytes) || table.maxBytes < 0)) ||
    ![table.tick, table.generation, table.at].every((n) => Number.isSafeInteger(n) && n >= 0)
  )
    invalid('Invalid committed sample stamp.')
  // Pin caller-owned arrays before scheduling any upload.
  table = pinDeformations(table)
  const rows = new Map(table.instances.map((row) => [row.instance, row]))
  if (rows.size !== table.instances.length) invalid('Duplicate instance.')
  const meshes = world.meshes.filter(
    (m) =>
      !world.deformations?.instances.some(
        (row) => m.id === 'deformation/' + row.instance && rows.has(row.instance),
      ),
  )
  const instances = world.instances.map((instance) => {
    const row = rows.get(instance.id)
    if (!row) return instance
    rows.delete(instance.id)
    if (!Number.isSafeInteger(row.generation) || row.generation < 0 || row.mappingRevision === undefined)
      invalid('Invalid instance generation or mapping revision.')
    const layout = layoutOf(row)
    const id = 'deformation/' + instance.id
    const mesh = layout ? indexedMesh(id, row.sample, layout) : undefined
    if (row.vertex) checkVertex(row.vertex, row.sample)
    if (table.path === 'vertex' && (!row.vertex || !supported(row.vertex)))
      throw fault(
        'unsupported',
        ['deformations', instance.id],
        'Vertex path needs at most four influences, four morphs and 512 matrices.',
      )
    meshes.push(mesh ?? renderMesh(id, row.sample))
    return { ...instance, mesh: id }
  })
  if (rows.size) invalid('Unknown instance.')
  return validateWorld({ ...world, meshes, instances, deformations: table })
}

type Held = { stamp: string; positions: Float64Array }
export type DeformationHistory = { at: number; time: number; tick: number; instances: Map<string, Held> }
function vertexOf(table: Deformations, row: DeformationRow) {
  return table.path !== 'cpu' && row.vertex && supported(row.vertex) ? row.vertex : undefined
}
/** Size per-view storage for history and vertex operands. Forced paths reject unsupported inputs or insufficient capacity. */
export function deformationPlan(pack: ScenePack, context: HostContext) {
  const { world } = context
  const split = context.plan.modules.some((m) => m.id === 'scene.deformationReader.vertex')
  const cpu = context.plan.modules.some((m) => m.id === 'scene.deformationReader.cpu')
  const base = pack.capacity('vertices')
  let n = base
  const table = world.deformations
  if (table)
    for (const row of table.instances) {
      const v = vertexOf(table, row)
      if ((split && !v) || (cpu && table.path === 'vertex'))
        throw fault(
          'unsupported',
          ['deformations', row.instance],
          'The selected implementation cannot draw this input.',
        )
      if (v)
        n +=
          v.palette.length * 3 +
          (layoutOf(row)?.representatives.length ?? row.sample.corners.length) *
            (3 + (v.morphs?.length ?? 0) + (v.normals ? 2 : 0))
    }
  const limit = Math.min(
    context.device.capabilities.limits.storageBytes,
    table?.maxBytes ?? Infinity,
    (context.device.capabilities.supports.includes('compute') ? 64 : 32) * 1024 * 1024,
  )
  const exceeds = (count: number) => count * 16 > limit || count >= 2 ** 24
  if (split && n === base) n++
  const fallback = cpu || (!split && exceeds(n) && table?.path !== 'vertex')
  const rows = fallback ? pack.capacity('vertices') : n
  if (exceeds(rows))
    throw new EngineFault(
      issue('animation.capacity', {
        path: ['deformations'],
        context: { limit, bytes: rows * 16, vertexBytes: n * 16 },
      }),
    )
  return { rows: split ? base : rows, operands: split ? rows - base : 0, fallback }
}
function matrix(instance: Instance) {
  const scale = instance.scale ?? 1
  return compose(
    instance.position,
    instance.rotation,
    typeof scale === 'number' ? [scale, scale, scale] : scale,
  )
}
/** Upload current operands and the last accepted positions for this view. History advances only after successful submission. */
export function uploadDeformations(
  context: HostContext,
  pack: ScenePack,
  state: { history?: DeformationHistory },
) {
  const { world, camera } = context
  const table = world.deformations
  const { rows, operands, fallback } = deformationPlan(pack, context)
  const n = rows + operands
  const offset = operands ? rows : 0
  if (fallback) context.measure('render.deformation.cpuFallback', 1)
  const out = new Float32Array(n * 4)
  let cursor = pack.capacity('vertices')
  const next = new Map<string, Held>()
  const byId = new Map(world.instances.map((i) => [i.id, i]))
  const last = state.history
  if (table)
    for (const row of table.instances) {
      const instance = byId.get(row.instance)!
      const base = pack.vertexBase(instance.mesh)
      const s = row.sample
      const stamp = JSON.stringify([
        world.id,
        table.scope,
        table.generation,
        row.generation,
        s.key,
        s.revision,
        s.topology,
        row.skeleton,
        row.bindingRevision,
        row.mappingRevision,
      ])
      const old = last?.instances.get(instance.id)
      const valid =
        context.historyValid &&
        last &&
        last.time <= context.time &&
        last.at <= table.at &&
        last.tick <= table.tick &&
        old?.stamp === stamp &&
        old.positions.length === s.corners.length * 3
      const positions = new Float64Array(s.corners.length * 3)
      const place = matrix(instance)
      const v = fallback ? undefined : vertexOf(table, row)
      const paletteBase = cursor - offset
      if (v)
        for (const m of v.palette)
          for (let r = 0; r < 3; r++) out.set([m[r], m[r + 4], m[r + 8], m[r + 12]], 4 * cursor++)
      const layout = layoutOf(row)
      const count = layout?.representatives.length ?? s.corners.length
      for (let i = 0; i < count; i++) {
        const corner = layout?.representatives[i] ?? i
        const j = s.corners[corner]
        const p = s.positions[j],
          q = transform(place, [p[0], p[1], p[2], 1])
        const o = (base + i) * 4
        for (let c = 0; c < 3; c++) {
          positions[corner * 3 + c] = q[c]
          out[o + c] = (valid ? old.positions[corner * 3 + c] : q[c]) - camera.position[c]
        }
        // Sign gives history validity. 0 denotes static, 1 CPU, >=2 vertex rows.
        out[o + 3] = (valid ? 1 : -1) * (v ? cursor - offset + 2 : 1)
        if (v) {
          out.set([...v.positions[j], (v.morphs?.length ?? 0) + (v.normals ? 8 : 0)], cursor++ * 4)
          const t = v.table
          for (let k = t.offsets[j]; k < t.offsets[j + 1]; k++) {
            const slot = k - t.offsets[j]
            out[4 * cursor + slot] = paletteBase + t.joints[k] * 3
            out[4 * cursor + slot + 4] = t.values[k]
          }
          cursor += 2
          for (const m of v.morphs ?? [])
            out.set([...(m.positions?.[j] ?? [0, 0, 0]), m.weight], cursor++ * 4)
          if (v.normals) {
            out.set([...v.normals[corner], 0], cursor++ * 4)
            out.set(v.tangents?.[corner] ?? [0, 0, 0, 0], cursor++ * 4)
          }
        }
      }
      if (layout) {
        // History belongs to authored corners. A seam can split at the
        // next sample even if both corners used one vertex in this sample.
        for (let i = 0; i < layout.remap.length; i++) {
          const source = layout.representatives[layout.remap[i]]
          if (source === i) continue
          for (let c = 0; c < 3; c++) positions[i * 3 + c] = positions[source * 3 + c]
        }
        context.measure('render.deformation.indexed', 1)
        context.measure('render.deformation.layoutBytes', layout.bytes)
      }
      next.set(row.instance, { stamp, positions })
      context.measure('render.deformation.' + (v ? 'vertex' : 'cpu'), 1)
      context.measure('render.deformation.history', valid ? 1 : 0)
    }
  if (!out.every(Number.isFinite)) invalid('A deformation operand overflows float32.')
  context.writeBuffer('scene.deformations', 0, out.subarray(0, rows * 4))
  if (operands) context.writeBuffer('scene.vertexOperands', 0, out.subarray(rows * 4))
  context.measure('render.deformation.bytes', out.byteLength)
  context.afterSubmit(() => {
    state.history = table
      ? { tick: table.tick, at: table.at, time: context.time, instances: next }
      : undefined
  })
}
