import {
  domain,
  reject,
  sameSource,
  type Geometry,
  type Correspondence,
} from 'everlight-engine/geometry'
import { weight, type Weights, type Adjacency } from 'everlight-engine/weights'
export type Influence = Readonly<{
  vertexKey: string
  jointKey: string
  weight: number
  locked?: boolean
}>
export type Rows = readonly Influence[]
export type Draft = Readonly<{ geometry: Geometry; jointKeys: readonly string[]; rows: Rows }>
function grouped(geo: Geometry, jointKeys: readonly string[], rows: Rows, complete = true) {
  const joints = new Set(domain(jointKeys))
  const groups = new Map(geo.pointKeys.map((k) => [k, new Map<string, Influence>()]))
  for (const [i, r] of rows.entries()) {
    if (!Number.isFinite(r.weight) || r.weight < 0) reject('skin.weight', i)
    const group = groups.get(r.vertexKey)
    if (!group) reject('skin.vertex', i, r.vertexKey)
    if (!joints.has(r.jointKey)) reject('skin.joint', i, r.jointKey)
    const existing = group.get(r.jointKey)
    if (existing?.weight && r.weight) reject('skin.duplicate', i, r.jointKey)
    if (!existing || r.weight) group.set(r.jointKey, r)
  }
  if (complete)
    for (const [k, g] of groups) {
      const total = [...g.values()].reduce((s, r) => s + r.weight, 0)
      if (Math.abs(total - 1) > 1e-6) reject('skin.sum', k)
    }
  return groups
}
/** Compile verified influences into point offsets, palette indices and normalized weights. */
export function pack(g: Geometry, jointKeys: readonly string[], rows: Rows) {
  const indices = new Map(jointKeys.map((k, i) => [k, i]))
  const offsets = [0],
    joints: number[] = [],
    values: number[] = [],
    sums: number[] = []
  for (const group of grouped(g, jointKeys, rows).values()) {
    const list = [...group.keys()]
      .sort()
      .map((k) => group.get(k)!)
      .filter((v) => v.weight > 0)
    const sum = list.reduce((s, r) => s + r.weight, 0)
    sums.push(sum)
    for (const r of list) {
      joints.push(indices.get(r.jointKey)!)
      values.push(r.weight / sum)
    }
    offsets.push(joints.length)
  }
  return Object.freeze({
    joints: Object.freeze(joints),
    values: Object.freeze(values),
    offsets: Object.freeze(offsets),
    sums: Object.freeze(sums),
  })
}
/** Report missing points, unknown joints, duplicates and invalid weight sums. */
function validate(g: Geometry, joints: readonly string[], rows: Rows) {
  try {
    return { ok: true as const, sums: pack(g, joints, rows).sums }
  } catch (error) {
    if (error instanceof Error && 'code' in error)
      return { ok: false as const, code: error.code, path: 'path' in error ? error.path : [] }
    throw error
  }
}
/** Copy named draft influences without requiring normalized scores. */
function define(geometry: Geometry, jointKeys: readonly string[], rows: Rows): Draft {
  grouped(geometry, jointKeys, rows, false)
  return Object.freeze({
    geometry,
    jointKeys: Object.freeze([...jointKeys]),
    rows: Object.freeze(rows.map((r) => Object.freeze({ ...r }))),
  })
}
/** Replace a point’s complete influence list while protecting locked values. */
function assign(point: string, list: readonly Omit<Influence, 'vertexKey'>[], draft: Draft) {
  const values = list.map((r) => ({ ...r, vertexKey: point }))
  if (!draft.geometry.pointKeys.includes(point) || !values.length) reject('skin.vertex', point)
  for (const row of draft.rows)
    if (
      row.vertexKey === point &&
      row.locked &&
      !values.some((r) => r.jointKey === row.jointKey && r.weight === row.weight && r.locked)
    )
      reject('skin.locked', point)
  return define(draft.geometry, draft.jointKeys, [
    ...draft.rows.filter((r) => r.vertexKey !== point),
    ...values,
  ])
}
type Pair = Pick<Influence, 'vertexKey' | 'jointKey'>
/** Protect specific influence pairs and reject locked totals above one. */
function lock(entries: readonly Pair[], draft: Draft) {
  if (
    entries.some(
      (p) => !draft.rows.some((r) => p.vertexKey === r.vertexKey && p.jointKey === r.jointKey),
    )
  )
    reject('skin.lock')
  const rows = draft.rows.map((r) =>
    entries.some((p) => p.vertexKey === r.vertexKey && p.jointKey === r.jointKey)
      ? { ...r, locked: true }
      : r,
  )
  const sums = new Map<string, number>()
  for (const r of rows)
    if (r.locked) {
      const total = (sums.get(r.vertexKey) ?? 0) + r.weight
      if (total > 1) reject('weight.sum', r.vertexKey)
      sums.set(r.vertexKey, total)
    }
  return define(draft.geometry, draft.jointKeys, rows)
}
/** Distribute remaining weight over unlocked scores per point. */
function normalize(locks: readonly Pair[], draft: Draft): Rows {
  const rows = lock(locks, draft).rows
  const groups = grouped(draft.geometry, draft.jointKeys, rows, false)
  return [...groups].flatMap(([vertexKey, group]) => {
    const list = [...group.values()],
      keys = [...group.keys()]
    const scores = Object.fromEntries(list.map((r) => [r.jointKey, r.weight]))
    const weights = weight.normalize(
      [keys],
      list.filter((r) => r.locked).map((r) => r.jointKey),
      scores,
    )
    return list.map((r) => ({ ...r, vertexKey, weight: weights[r.jointKey] }))
  })
}
/** Turn unit segment parameters into complementary endpoint weights. */
function fromSegments(
  u: Weights,
  j0: string | Readonly<Record<string, string>>,
  j1: string | Readonly<Record<string, string>>,
  geo: Geometry,
): Rows {
  const t = weight.fromAttribute(u, geo.pointKeys)
  return geo.pointKeys.flatMap((vertexKey) => {
    const a = typeof j0 === 'string' ? j0 : j0[vertexKey],
      b = typeof j1 === 'string' ? j1 : j1[vertexKey]
    domain([a, b])
    return [
      { vertexKey, jointKey: a, weight: 1 - t[vertexKey] },
      { vertexKey, jointKey: b, weight: t[vertexKey] },
    ]
  })
}
/** Interpolate joint channels through explicit parents and reject ambiguous locked edits. */
function transfer(map: Correspondence, draft: Draft, choose: Readonly<Record<string, string>> = {}) {
  sameSource(draft.geometry, map.from)
  const original = grouped(map.from, draft.jointKeys, draft.rows)
  const rows = map.to.pointKeys.flatMap((vertexKey) => {
    const out = new Map<string, number>()
    const selected = Object.hasOwn(choose, vertexKey) ? choose[vertexKey] : undefined
    if (
      selected !== undefined &&
      !map.parents[vertexKey].some((p) => p.key === selected && p.factor > 0)
    )
      reject('skin.selection', vertexKey)
    const parents = selected === undefined ? map.parents[vertexKey] : [{ key: selected, factor: 1 }]
    for (const { key, factor } of parents) {
      for (const row of original.get(key)!.values()) {
        if (factor > 0 && factor < 1 && row.locked) reject('skin.locked', key)
        out.set(row.jointKey, (out.get(row.jointKey) ?? 0) + factor * row.weight)
      }
    }
    return [...out].map(([jointKey, weight]) => ({
      vertexKey,
      jointKey,
      weight,
      ...(parents.some((p) => p.factor === 1 && original.get(p.key)!.get(jointKey)?.locked) && {
        locked: true,
      }),
    }))
  })
  return { value: define(map.to, draft.jointKeys, rows), lost: map.lost }
}
/** Limit influences per point and report lost mass before renormalization. */
function prune(count: number, draft: Draft) {
  const lost: Influence[] = []
  const rows = [...grouped(draft.geometry, draft.jointKeys, draft.rows).values()].flatMap((group) => {
    const list = [...group.values()]
    const { value } = weight.remap(
      count,
      list.filter((r) => r.locked).map((r) => r.jointKey),
      Object.fromEntries(list.map((r) => [r.jointKey, r.weight])),
    )
    for (const r of list) if (!Object.hasOwn(value, r.jointKey)) lost.push(r)
    return list.filter((r) => Object.hasOwn(value, r.jointKey))
  })
  return {
    value: define(draft.geometry, draft.jointKeys, rows),
    lost,
    mass: lost.reduce((s, r) => s + r.weight, 0),
  }
}
/** Average joint channels over adjacent points and restore locked shares. */
function smooth(adjacency: Adjacency, passes: number, draft: Draft) {
  const groups = grouped(draft.geometry, draft.jointKeys, draft.rows)
  const rows = draft.jointKeys.flatMap((jointKey) => {
    const channel = Object.fromEntries(
      [...groups].map(([k, group]) => [k, group.get(jointKey)?.weight ?? 0]),
    )
    const locks = draft.rows.filter((r) => r.locked && r.jointKey === jointKey).map((r) => r.vertexKey)
    const output = weight.smooth(adjacency, passes, channel, locks)
    return draft.geometry.pointKeys.map((vertexKey) => ({
      vertexKey,
      jointKey,
      weight: output[vertexKey],
      locked: locks.includes(vertexKey),
    }))
  })
  const next = define(draft.geometry, draft.jointKeys, rows)
  return define(draft.geometry, draft.jointKeys, normalize([], next))
}
/** Combine contributions from joints mapped to a common destination. */
function remap(mapping: Readonly<Record<string, string>>, draft: Draft) {
  const joints = [...new Set(draft.jointKeys.map((k) => mapping[k]))]
  const rows = [...grouped(draft.geometry, draft.jointKeys, draft.rows).entries()].flatMap(
    ([vertexKey, g]) => {
      const sums = new Map<string, number>()
      for (const r of g.values()) {
        const key = mapping[r.jointKey]
        if (!key || (r.locked && key !== r.jointKey)) reject('skin.mapping', r.jointKey)
        sums.set(key, (sums.get(key) ?? 0) + r.weight)
      }
      for (const [k, source] of g)
        if (source.locked && sums.get(k) !== source.weight) reject('skin.locked', vertexKey, k)
      return [...sums].map(([jointKey, weight]) => ({
        vertexKey,
        jointKey,
        weight,
        locked: !!g.get(jointKey)?.locked,
      }))
    },
  )
  return {
    value: define(draft.geometry, joints, rows),
    lost: draft.jointKeys.filter((k) => mapping[k] !== k),
  }
}
/** Apply one-to-one point and joint maps while preserving protected values. */
function mirror(
  points: Readonly<Record<string, string>>,
  joints: Readonly<Record<string, string>>,
  draft: Draft,
) {
  domain(Object.values(points))
  domain(Object.values(joints))
  const rows = draft.rows.map((r) => ({
    ...r,
    vertexKey: points[r.vertexKey],
    jointKey: joints[r.jointKey],
  }))
  for (const r of draft.rows)
    if (
      r.locked &&
      !rows.some(
        (p) =>
          p.locked && p.vertexKey === r.vertexKey && p.jointKey === r.jointKey && p.weight === r.weight,
      )
    )
      reject('skin.locked', r.vertexKey)
  return define(draft.geometry, draft.jointKeys, rows)
}
/** Edit named influence rows before binding. */
export const editing = {
  define,
  validate,
  assign,
  lock,
  normalize,
  fromSegments,
  transfer,
  prune,
  smooth,
  remap,
  mirror,
}
