/** Inspect detached traces without loading a renderer or solver. @module */
import type { AnimationPlan, AnimationSample } from 'everlight-engine/animation'
import { animation, type Request } from '@everlight/motion-runtime'
import { transform, type TRS, type Mat4 } from 'everlight-engine/spatial'
import type { Geometry } from 'everlight-engine/geometry'
import type { Residual } from 'everlight-engine/constraints'
type Trace = Pick<AnimationPlan, 'source' | 'order' | 'outputs' | 'nodes'>
/** Collect the required calls for one output in evaluation order. */
function dependencies(plan: Trace, output: string) {
  const ref = plan.source.outputs[output]
  if (!Object.hasOwn(plan.source.outputs, output)) throw RangeError('inspect.output')
  const required = new Set([ref.from])
  for (const n of [...plan.nodes].reverse())
    if (required.has(n.id)) {
      for (const s of Object.values(n.inputs)) if ('from' in s.ref) required.add(s.ref.from)
    }
  return plan.order.filter((id) => required.has(id))
}
/** Reconstruct call paths and definition revisions from a detached plan trace. */
function provenance(plan: Trace, output: string) {
  const ids = new Set(dependencies(plan, output))
  return structuredClone(
    plan.nodes
      .filter((n) => ids.has(n.id))
      .map((n) => ({ source: plan.source.id, library: plan.source.library, ...n })),
  )
}
function ids(values: readonly string[]) {
  if (values.some((k) => typeof k !== 'string' || !k) || new Set(values).size !== values.length)
    throw RangeError('inspect.keys')
  return [...values]
}
type SourceSkeleton = {
  keys: readonly string[]
  revision: string
  joints?: readonly { key: string; parent: string | null }[]
}
/** List joint keys and parent-first evaluation rows from an authored skeleton. */
function skeleton(s: SourceSkeleton) {
  const keys = ids(s.keys)
  if (!s.revision || !keys.length || (s.joints && s.joints.length !== keys.length))
    throw RangeError('inspect.skeleton')
  const seen = new Set<string>()
  const rows = keys.map((key, index) => {
    const j = s.joints?.[index]
    if (j && (key !== j.key || (j.parent !== null && !seen.has(j.parent))))
      throw RangeError('inspect.parent')
    seen.add(key)
    return { key, index, parent: j?.parent }
  })
  return { revision: s.revision, count: keys.length, keys, rows }
}
type PoseSource = {
  kind: string
  skeleton: SourceSkeleton
  locals?: Readonly<Record<string, TRS>>
  globals?: Readonly<Record<string, Mat4>>
}
/** Inspect a joint in local and accumulated coordinates without altering the source pose.
 * Joint traces require a complete parent-first hierarchy and either local TRS or global matrices. */
function pose(p: PoseSource, key?: string) {
  const tree = skeleton(p.skeleton)
  const result = { kind: p.kind, ...tree }
  if (key === undefined) return { ...result, joint: undefined }
  if (!tree.keys.includes(key) || !p.skeleton.joints) throw RangeError('inspect.joint')
  const world = new Map<string, Mat4>()
  for (const row of tree.rows) {
    const parent = row.parent === null ? transform.identity() : world.get(row.parent!)!
    const t = p.locals?.[row.key],
      provided = p.globals?.[row.key]
    if (!t && !provided) throw RangeError('inspect.pose')
    const local = t
      ? transform.trs(t.translation, t.rotation, t.scale)
      : transform.relative(parent, provided!)
    const global = transform.compose(parent, local)
    world.set(row.key, global)
    if (row.key === key) return { ...result, joint: { ...row, local, global, translationUnit: 'm' } }
  }
  throw RangeError('inspect.joint')
}
type RigSource = {
  controls: object
  drivers?: readonly { channel: { param: { key: string } }; target: unknown }[]
}
/** List public control names in declaration order. */
function rig(r: RigSource): string[]
/** Trace targets connected to a named driver channel. */
function rig(r: RigSource, key: string): unknown[]
function rig(r: RigSource, key?: string) {
  const names = ids(Array.isArray(r.controls) ? r.controls.map((c) => c.key) : Object.keys(r.controls))
  if (key === undefined) return names
  const targets = (r.drivers ?? []).filter((d) => d.channel.param.key === key).map((d) => d.target)
  if (!key || (!targets.length && !names.includes(key))) throw RangeError('inspect.control')
  return structuredClone(targets)
}
type Condition = { id: string; active?: boolean; weight?: number; reason?: string }
/** Read rule ids in declaration order. */
function constraints(r: readonly Condition[]): string[]
/** Include inactive rules and the reason each was excluded. */
function constraints(
  r: readonly Condition[],
  details: true,
): { id: string; active: boolean; reason: string | undefined }[]
function constraints(r: readonly Condition[], details?: true) {
  const names = ids(r.map((c) => c.id))
  if (!details) return names
  return r.map((c) => {
    const active = c.active !== false && c.weight !== 0
    return {
      id: c.id,
      active,
      reason: active ? undefined : (c.reason ?? (c.weight === 0 ? 'zeroWeight' : 'disabled')),
    }
  })
}
type ErrorValue = { id: string; error: number }
/** Rank scalar residuals by magnitude or solver residuals by normalized error across units. */
function residuals<T extends ErrorValue | Residual>(input: readonly T[] | { residuals: readonly T[] }) {
  const values = 'residuals' in input ? input.residuals : input
  ids(values.map((v) => v.id))
  const score = (v: T) => Math.abs('error' in v ? v.error : v.normalized)
  if (values.some((r) => !Number.isFinite(score(r)))) throw RangeError('inspect.residual')
  return structuredClone([...values].sort((a, b) => score(b) - score(a)))
}
type Influence = { vertexKey: string; weight: number; jointKey?: string }
/** Sum raw influence weights by source vertex. */
function weights(r: readonly Influence[]): Record<string, number>
/** Read original influence rows with palette slots for one bound vertex. */
function weights(
  r: { rows: readonly Influence[]; jointKeys: readonly string[] },
  point: string,
): { sum: number; influences: (Influence & { slot: number })[] }
function weights(
  r: readonly Influence[] | { rows: readonly Influence[]; jointKeys: readonly string[] },
  point?: string,
) {
  const sums = new Map<string, number>()
  const rows = 'rows' in r ? r.rows : r
  for (const v of rows) {
    const sum = (sums.get(v.vertexKey) ?? 0) + v.weight
    if (!v.vertexKey || v.weight < 0 || !Number.isFinite(sum)) throw RangeError('inspect.weight')
    sums.set(v.vertexKey, sum)
  }
  if (!('rows' in r)) return Object.fromEntries(sums)
  if (!point || !sums.has(point)) throw RangeError('inspect.point')
  const palette = ids(r.jointKeys)
  const influences = rows
    .filter((v) => v.vertexKey === point)
    .map((v) => {
      const slot = palette.indexOf(v.jointKey!)
      if (slot < 0) throw RangeError('inspect.joint')
      return { ...v, slot }
    })
  return { sum: sums.get(point)!, influences }
}
type Surface = Pick<Geometry, 'sample' | 'bounds' | 'positions'> &
  Partial<Pick<Geometry, 'pointKeys' | 'normals' | 'corners' | 'stage' | 'space'>>
/** Trace a sampled point through supplied deformation stages, retaining every incident corner normal. */
function deformation(g: Surface | readonly Surface[], point?: string) {
  const list: readonly Surface[] = 'positions' in g ? [g] : g
  if (!list.length) throw RangeError('inspect.stages')
  const stages = list.map((surface) => {
    if (!Number.isSafeInteger(surface.sample) || surface.sample < 0) throw RangeError('inspect.sample')
    const i = point === undefined ? -1 : (surface.pointKeys?.indexOf(point) ?? -1)
    if (point !== undefined && i < 0) throw RangeError('inspect.point')
    return {
      sample: surface.sample,
      stage: surface.stage,
      space: surface.space,
      bounds: surface.bounds,
      points: surface.positions.length,
      position: surface.positions[i],
      normals: surface.normals?.filter((_, k) => surface.corners?.[k] === i),
    }
  })
  return structuredClone({ ...stages.at(-1)!, stages })
}
export type Measurements = Readonly<{
  cpuMicroseconds?: number
  gpuMicroseconds?: number
  transferBytes?: number
}>
/** Count samples and solves after culling. Optional hardware observations retain missing values as null. */
function cost(requests: readonly Request[], capture?: Measurements) {
  const active = requests.filter((r) => !animation.cull(r))
  const plan = {
    requests: requests.length,
    solves: active.length,
    samples: new Set(active.map(animation.cache)).size,
  }
  if (!capture) return plan
  for (const v of Object.values(capture))
    if (v !== undefined && (!Number.isFinite(v) || v < 0)) throw RangeError('inspect.cost')
  return {
    ...plan,
    cpuMicroseconds: capture.cpuMicroseconds ?? null,
    gpuMicroseconds: capture.gpuMicroseconds ?? null,
    transferBytes: capture.transferBytes ?? null,
  }
}
export const inspect = {
  dependencies,
  provenance,
  residuals,
  skeleton,
  pose,
  rig,
  constraints,
  weights,
  deformation,
  /** Report executed nodes and output keys for a single evaluation. */
  motion: (sample: AnimationSample) => ({
    executed: ids(sample.executed),
    outputs: ids(Object.keys(sample.values)),
  }),
  /** Return stable contact keys for a committed lock table. */
  contacts: (locks: Readonly<Record<string, unknown>>) => ids(Object.keys(locks)).sort(),
  /** Copy solver status and iteration count alongside reported conflicts and clamped axes. */
  solver: (s: {
    status: string
    iterations: number
    publishable: boolean
    conflicts?: readonly string[]
    clamped?: readonly string[]
  }) => {
    if (!s.status || !Number.isSafeInteger(s.iterations) || s.iterations < 0)
      throw RangeError('inspect.solver')
    return {
      status: s.status,
      iterations: s.iterations,
      publishable: s.publishable,
      conflicts: [...(s.conflicts ?? [])],
      clamped: [...(s.clamped ?? [])],
    }
  },
  cost,
}
