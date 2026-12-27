import type { Instance, RenderWorld } from './types'
import type { Stamp } from '../engine'
import { fault } from '../ir/fault'
import { canonical, freeze } from '../ir/data'

type Rows = readonly Instance[]
type Layout = { used: Set<string>; indices: Map<string, number> }
type Changes = { parent: WeakRef<Rows>; at: readonly number[]; layout: Layout }
const edits = new WeakMap<Rows, Changes>()
const layouts = new WeakMap<Rows, Layout>()
const checked = new WeakMap<Layout, { meshes: string[]; surfaces: string[] }>()
const absent: readonly number[] = []
function layoutOf(rows: Rows): Layout {
  let layout = layouts.get(rows)
  if (!layout) {
    const used = new Set<string>(),
      indices = new Map<string, number>()
    rows.forEach((row, i) => {
      used.add(row.surface)
      indices.set(row.id, i)
    })
    layout = { used, indices }
    if (Object.isFrozen(rows)) layouts.set(rows, layout)
  }
  return layout
}
export const usedSurfaces = (rows: Rows) => layoutOf(rows).used
export const instanceLayout = (rows: Rows) => layouts.get(rows)
export function changedInstances(previous: Rows | undefined, next: Rows) {
  if (!previous) return
  if (previous === next && layouts.has(next)) return absent
  const change = edits.get(next)
  return change?.parent.deref() === previous ? change.at : undefined
}
function sameBindings(a: Instance, b: Instance) {
  const parity = (s: Instance['scale']) =>
    typeof s === 'object' ? s[0] * s[1] * s[2] < 0 : (s ?? 1) < 0
  return (
    a.id === b.id &&
    a.mesh === b.mesh &&
    a.surface === b.surface &&
    a.castShadow === b.castShadow &&
    parity(a.scale) === parity(b.scale) &&
    (a.tags === b.tags || JSON.stringify(a.tags) === JSON.stringify(b.tags))
  )
}
function finish(previous: Rows | undefined, next: Instance[], at: number[]): Rows {
  Object.freeze(next)
  if (
    previous &&
    previous.length === next.length &&
    layouts.has(previous) &&
    at.every((i) => sameBindings(previous[i], next[i]))
  ) {
    if (!at.length) return previous
    const layout = layoutOf(previous)
    layouts.set(next, layout)
    edits.set(next, { parent: new WeakRef(previous), at: Object.freeze(at), layout })
  } else layoutOf(next)
  return next
}
function sameVector(a: readonly number[] | undefined, b: readonly number[] | undefined) {
  return a === b || (!!a && a.length === b?.length && a.every((v, i) => Object.is(v, b[i])))
}
function sameInstance(a: Instance, b: Instance) {
  return (
    a === b ||
    (sameBindings(a, b) &&
      sameVector(a.position, b.position) &&
      sameVector(a.rotation, b.rotation) &&
      (Object.is(a.scale, b.scale) ||
        (typeof a.scale === 'object' && typeof b.scale === 'object' && sameVector(a.scale, b.scale))))
  )
}
/** Immutable source segments preserve order. Only the segments replaced by their producer are compared. */
export function instancePublisher() {
  let sources: readonly Rows[] = []
  let lengths: readonly number[] = []
  let previous: Rows | undefined
  return (...groups: readonly Rows[]) => {
    let offset = 0,
      draft: Instance[] | undefined
    const at: number[] = []
    const same =
      previous && groups.length === sources.length && groups.every((g, i) => g.length === lengths[i])
    for (const [k, group] of groups.entries()) {
      if (!same || group !== sources[k] || !Object.isFrozen(group)) {
        for (let j = 0; j < group.length; j++) {
          const i = offset + j,
            item = group[j]
          if (same && sameInstance(previous![i], item)) continue
          draft ??= same ? previous!.slice() : []
          draft[i] = item
          at.push(i)
        }
      }
      offset += group.length
    }
    sources = groups.slice()
    lengths = groups.map((g) => g.length)
    if (!same || draft) previous = finish(same ? previous : undefined, draft ?? [], at)
    return previous!
  }
}
const names = (a: readonly { id: string }[], b: readonly string[]) =>
  a.length === b.length && a.every((x, i) => x.id === b[i])
export function validationRows(world: RenderWorld) {
  const layout = layouts.get(world.instances)
  const proof = layout && checked.get(layout)
  if (!proof || !names(world.meshes, proof.meshes) || !names(world.surfaces, proof.surfaces)) return
  if (verified.has(world.instances)) return absent
  const edit = edits.get(world.instances)
  const parent = edit?.parent.deref()
  return parent && verified.has(parent) ? edit!.at : undefined
}
const verified = new WeakSet<Rows>()
export function acceptRows(world: RenderWorld) {
  const layout = layouts.get(world.instances)
  if (!layout) return
  checked.set(layout, {
    meshes: world.meshes.map((m) => m.id),
    surfaces: world.surfaces.map((s) => s.id),
  })
  verified.add(world.instances)
}
export function instanceChanges(rows: Rows) {
  const edit = edits.get(rows)
  return { total: rows.length, touched: edit?.at.length ?? rows.length, incremental: !!edit }
}

export type SceneVersion = Readonly<{
  world: string
  lineage: string
  base: number
  publication: Stamp | null
  snapshot: string
}>
type Key = 'meshes' | 'textures' | 'surfaces' | 'instances' | 'lights' | 'probes'
type Row<K extends Key> = NonNullable<RenderWorld[K]>[number]
type Edit = {
  [K in Key]:
    | Readonly<{ table: K; op: 'put'; row: Row<K>; beforeId?: string | null }>
    | Readonly<{ table: K; op: 'remove'; id: string }>
}[Key]
export type SceneUpdate =
  | Readonly<{ kind: 'snapshot'; world: RenderWorld; version: SceneVersion }>
  | Readonly<{
      kind: 'delta'
      version: SceneVersion
      parent: SceneVersion
      rows: readonly Edit[]
      environment?: RenderWorld['environment']
      eraseInputs?: readonly string[]
      deformations?: RenderWorld['deformations'] | null
      fallback?: Readonly<{ version: SceneVersion; world: RenderWorld }>
    }>
const versions = new WeakMap<RenderWorld, SceneVersion>()
export const sceneVersion = (world: RenderWorld) => versions.get(world)
const key = (v: SceneVersion) => canonical([v.world, v.lineage, v.base, v.publication, v.snapshot])
const reject = (s: string): never => {
  throw fault('sceneBase', ['sceneUpdate'], s)
}
/** Builds a candidate. The normal view validation/installation is still the only commit point. */
export function prepareDelta(previous: RenderWorld, change: SceneUpdate): RenderWorld {
  const target = freeze(structuredClone(change.version))
  const published = target.publication
  if (
    published &&
    (!published.scope?.id ||
      !published.clock ||
      !Array.isArray(published.source) ||
      [published.scope.generation, published.at, published.revision].some(
        (n) => !Number.isSafeInteger(n) || n < 0,
      ))
  )
    return reject('Invalid publication identity.')
  if (
    !target.world ||
    !target.lineage ||
    !target.snapshot ||
    !Number.isSafeInteger(target.base) ||
    target.base < 0
  )
    return reject('Expected a world, lineage, snapshot and a safe base revision.')
  const parent = versions.get(previous)
  const snapshot = (source: RenderWorld) => {
    if (source.id !== target.world || source.revision !== target.base)
      return reject('Snapshot does not match its world revision.')
    const world = { ...source, instances: finish(undefined, source.instances.slice(), []) }
    versions.set(world, target)
    return world
  }
  if (change.kind === 'snapshot') return snapshot(change.world)
  if (
    !parent ||
    key(parent) !== key(change.parent) ||
    parent.world !== target.world ||
    parent.lineage !== target.lineage
  ) {
    if (change.fallback && key(change.fallback.version) === key(target))
      return snapshot(change.fallback.world)
    return reject('The installed scene is not the parent of this delta.')
  }
  if (parent.snapshot === target.snapshot)
    throw fault('sceneConflict', ['sceneUpdate'], 'A new scene needs a new immutable snapshot.')
  const draft = { ...previous, revision: target.base }
  const seen = new Map<string, string>()
  const transforms = change.rows.every(
    (edit) =>
      edit.table === 'instances' &&
      edit.op === 'put' &&
      edit.beforeId === undefined &&
      layoutOf(previous.instances).indices.has(edit.row.id),
  )
  let instances: Instance[] | undefined
  const indices: number[] = []
  for (const edit of change.rows) {
    const id = edit.op === 'put' ? edit.row.id : edit.id
    const k = JSON.stringify([edit.table, id])
    if (seen.has(k) && !(seen.get(k) === 'remove' && edit.op === 'put'))
      return reject('Repeated scene edit.')
    seen.set(k, edit.op)
    if (transforms && edit.table === 'instances' && edit.op === 'put') {
      const index = layoutOf(previous.instances).indices.get(id)!
      instances ??= previous.instances.slice()
      instances[index] = edit.row
      indices.push(index)
      continue
    }
    const rows: Row<Key>[] = [...(draft[edit.table] ?? [])]
    const i = rows.findIndex((r) => r.id === id)
    if (i >= 0) rows.splice(i, 1)
    if (edit.op === 'put') {
      const where =
        edit.beforeId === undefined && i >= 0
          ? i
          : edit.beforeId == null
            ? rows.length
            : rows.findIndex((r) => r.id === edit.beforeId)
      if (where < 0) return reject('Unknown ordering anchor.')
      rows.splice(where, 0, edit.row)
    } else if (i < 0) return reject('Unknown removed row.')
    Object.assign(draft, { [edit.table]: rows })
  }
  if (instances) draft.instances = finish(previous.instances, instances, indices)
  else if (draft.instances !== previous.instances)
    draft.instances = finish(undefined, draft.instances.slice(), [])
  if (change.environment || change.eraseInputs) {
    const env = { ...previous.environment, ...change.environment }
    for (const k of change.eraseInputs ?? []) delete env[k]
    draft.environment = env
  }
  if (change.deformations !== undefined) draft.deformations = change.deformations ?? undefined
  versions.set(draft, target)
  return draft
}

/** Snapshot identity supplied by a publisher, independent of legacy world revisions. */
export function sameCut(left: RenderWorld | undefined, right: RenderWorld) {
  if (!left) return false
  if (left === right) return true
  // Legacy consumers share by world id + revision. A versioned update has its own lineage.
  return !versions.has(left) && !versions.has(right) && left.id === right.id
}
