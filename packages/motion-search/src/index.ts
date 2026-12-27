/** Versioned motion features and stable exact nearest-neighbour ranking. @module */
import { transform, type Mat4, type Vec3 } from 'everlight-engine/spatial'
export type Features = readonly number[]
export type MotionRow = {
  id: string
  vector: Features
  contacts: readonly string[]
  tags?: readonly string[]
}
export type Statistics = { revision: string; mean: Features; scale: Features; weights: Features }
function keys(list: readonly string[]) {
  for (const k of list) if (typeof k !== 'string' || !k) throw RangeError('search.keys')
  if (new Set(list).size !== list.length) throw RangeError('search.keys')
  return list
}
function checked(v: Features, n: number) {
  if (!n || v.length !== n || !Array.from(v).every(Number.isFinite)) throw RangeError('search.dimension')
  return v
}
/** Standardize features with finite means and positive scales. */
function normalize(v: Features, s: Statistics) {
  const n = s.mean.length
  checked(v, n)
  checked(s.mean, n)
  checked(s.scale, n)
  if (s.scale.some((x) => x <= 0)) throw RangeError('search.scale')
  return checked(
    v.map((x, i) => (x - s.mean[i]) / s.scale[i]),
    n,
  )
}
/** Apply square-root metric weights and reject zero or negative metrics. */
function weight(v: Features, w: Features) {
  checked(w, v.length)
  checked(v, w.length)
  if (w.some((x) => x < 0) || !w.some((x) => x > 0)) throw RangeError('search.weight')
  return checked(
    v.map((x, i) => x * Math.sqrt(w[i])),
    v.length,
  )
}
function squared(a: Features, b: Features) {
  let cost = 0
  for (let i = 0; i < a.length; i++) cost += (a[i] - b[i]) ** 2
  if (!Number.isFinite(cost)) throw RangeError('search.cost')
  return cost
}
/** Sum squared differences over matching finite feature vectors. */
function distance(a: Features, b: Features) {
  checked(b, a.length)
  checked(a, b.length)
  return squared(a, b)
}
// A structural copy (including a deserialized index) must still validate each row.
// Only this module's frozen result owns validated, equally sized feature arrays.
const validated = new WeakSet<object>()
type Branch = Readonly<{ row: number; axis: number; left?: Branch; right?: Branch }>
type Hit = { id: string; cost: number }
const compare = (a: Hit, b: Hit) => a.cost - b.cost || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
/** Freeze normalized features and contact metadata under one statistics revision.
 * The optional kd-tree indexes the same weighted metric as exhaustive ranking. */
function index(stats: Statistics, rows: readonly MotionRow[], method: 'linear' | 'kd-tree' = 'linear') {
  if (method !== 'linear' && method !== 'kd-tree') throw RangeError('search.index')
  if (!stats.revision || !rows.length || new Set(rows.map((r) => r.id)).size !== rows.length)
    throw RangeError('search.id')
  const spec = Object.freeze({
    revision: stats.revision,
    mean: Object.freeze([...stats.mean]),
    scale: Object.freeze([...stats.scale]),
    weights: Object.freeze([...stats.weights]),
  })
  const data = rows.map((r) => {
    if (!r.id) throw RangeError('search.id')
    return Object.freeze({
      id: r.id,
      features: Object.freeze(weight(normalize(r.vector, spec), spec.weights)),
      contacts: Object.freeze([...keys(r.contacts)]),
      tags: Object.freeze([...keys(r.tags ?? [])]),
    })
  })
  function partition(ids: number[], depth = 0): Branch | undefined {
    if (!ids.length) return
    const axis = depth % spec.mean.length
    ids.sort(
      (a, b) =>
        data[a].features[axis] - data[b].features[axis] ||
        (data[a].id < data[b].id ? -1 : data[a].id > data[b].id ? 1 : 0),
    )
    const mid = Math.floor(ids.length / 2)
    return Object.freeze({
      row: ids[mid],
      axis,
      left: partition(ids.slice(0, mid), depth + 1),
      right: partition(ids.slice(mid + 1), depth + 1),
    })
  }
  const tree = method === 'kd-tree' ? partition(data.map((_, i) => i)) : undefined
  const result = Object.freeze({ spec, data: Object.freeze(data), ...(tree && { tree }) })
  validated.add(result)
  return result
}
type Index = ReturnType<typeof index>
export type Request = {
  revision: string
  vector: Features
  required: readonly string[]
  forbiddenTags?: readonly string[]
  current?: string
  switchCost?: number
}
/** Require all named contacts and exclude forbidden tags. */
function filter(index: Index, required: readonly string[], forbiddenTags: readonly string[] = []) {
  keys(required)
  keys(forbiddenTags)
  return index.data.filter((r) => eligible(r, required, forbiddenTags))
}
function eligible(
  row: Index['data'][number],
  required: readonly string[],
  forbidden?: readonly string[],
) {
  for (let i = 0; i < required.length; i++) if (!row.contacts.includes(required[i])) return false
  if (forbidden)
    for (let i = 0; i < forbidden.length; i++) if (row.tags.includes(forbidden[i])) return false
  return true
}
/** Charge a nonnegative penalty when changing candidates. */
function continuity(id: string, current?: string, cost = 0) {
  if (!id || current === '' || !(cost >= 0 && Number.isFinite(cost))) throw RangeError('search.switch')
  return current !== undefined && id !== current ? cost : 0
}
function prepare(index: Index, query: Request) {
  if (query.revision !== index.spec.revision) throw RangeError('search.revision')
  const v = weight(normalize(query.vector, index.spec), index.spec.weights)
  if (
    query.current === '' ||
    (query.switchCost !== undefined && (!Number.isFinite(query.switchCost) || query.switchCost < 0))
  )
    throw RangeError('search.switch')
  keys(query.required)
  keys(query.forbiddenTags ?? [])
  const metric = validated.has(index) ? squared : distance
  function score(r: Index['data'][number]): Hit {
    const cost = metric(v, r.features) + continuity(r.id, query.current, query.switchCost)
    if (!Number.isFinite(cost)) throw RangeError('search.cost')
    return { id: r.id, cost }
  }
  return { score, v }
}
/** Rank eligible rows by total cost with a stable key tie-break. */
function rank(index: Index, query: Request) {
  const { score } = prepare(index, query)
  const hits: Hit[] = []
  for (const row of index.data)
    if (eligible(row, query.required, query.forbiddenTags)) hits.push(score(row))
  return hits.sort(compare)
}
/** Visit at most the requested number of indexed rows and report whether the top k are proven exact.
 * A truncated traversal may return fewer than k eligible rows and never certifies an unvisited branch. */
function search(index: Index, query: Request, k: number, limit = index.data.length) {
  if (!Number.isSafeInteger(k) || k < 1 || !Number.isSafeInteger(limit) || limit < 1)
    throw RangeError('search.count')
  const { score, v } = prepare(index, query)
  const hits: Hit[] = []
  let visited = 0,
    exact = true
  function consider(i: number) {
    visited++
    const row = index.data[i]
    if (!eligible(row, query.required, query.forbiddenTags)) return
    const hit = score(row)
    if (hits.length === k && compare(hit, hits.at(-1)!) >= 0) return
    let left = 0,
      right = hits.length
    while (left < right) {
      const mid = (left + right) >>> 1
      if (compare(hits[mid], hit) <= 0) left = mid + 1
      else right = mid
    }
    hits.splice(left, 0, hit)
    if (hits.length > k) hits.pop()
  }
  function visit(node?: Branch) {
    if (!node) return
    if (visited >= limit) {
      exact = false
      return
    }
    consider(node.row)
    const d = v[node.axis] - index.data[node.row].features[node.axis]
    visit(d < 0 ? node.left : node.right)
    // Equality can still improve the stable key tie-break. Continuity penalties are nonnegative.
    if (hits.length < k || d * d <= hits.at(-1)!.cost) visit(d < 0 ? node.right : node.left)
  }
  if (index.tree) visit(index.tree)
  else {
    for (let i = 0; i < Math.min(index.data.length, limit); i++) consider(i)
    exact = visited === index.data.length
  }
  return { hits, visited, exact }
}
/** Select the closest eligible motion or a positive number of top matches. */
function nearest(i: Index, q: Request): { id: string; cost: number }
/** Select the closest eligible motion or a positive number of top matches. */
function nearest(i: Index, q: Request, k: number): { id: string; cost: number }[]
/** Select the closest eligible motion or a positive number of top matches. */
function nearest(i: Index, q: Request, k?: number) {
  if (k !== undefined && (!Number.isSafeInteger(k) || k < 1)) throw RangeError('search.count')
  const choices = i.tree ? search(i, q, k ?? 1).hits : rank(i, q)
  if (!choices.length) throw RangeError('search.noMatch')
  return k === undefined ? choices[0] : choices.slice(0, k)
}
/** Validate and copy rows with their statistics revision. */
function define(s: Statistics, rows: readonly MotionRow[]) {
  index(s, rows)
  return structuredClone({ s, rows })
}
/** Append a unique sample with matching dimensions. */
function add(rows: readonly MotionRow[], row: MotionRow) {
  if (!row.id || rows.some((r) => r.id === row.id)) throw RangeError('search.id')
  checked(row.vector, rows[0]?.vector.length ?? row.vector.length)
  keys(row.contacts)
  keys(row.tags ?? [])
  return structuredClone([...rows, row])
}
/** Difference feature vectors over a positive time interval. */
function velocity(a: Features, b: Features, h: number) {
  if (!Number.isFinite(h) || h <= 0) throw RangeError('search.time')
  checked(a, b.length)
  checked(b, a.length)
  return checked(
    b.map((x, i) => (x - a[i]) / h),
    a.length,
  )
}
/** Encode active contact keys in a fixed order. */
function contact(order: readonly string[], active: readonly string[]) {
  keys(order)
  keys(active)
  if (active.some((k) => !order.includes(k))) throw RangeError('search.keys')
  return order.map((k) => Number(active.includes(k)))
}
/** Concatenate finite feature groups in authored order. */
function flatten(v: readonly Features[]) {
  if (!v.length) throw RangeError('search.dimension')
  return v.flatMap((row) => checked(row, row.length))
}
function pose(groups: readonly Features[]): number[]
/** Read root-relative joint translations and the first two orientation columns in authored key order. */
function pose(joints: readonly string[], globals: Readonly<Record<string, Mat4>>, root: string): number[]
function pose(
  input: readonly Features[] | readonly string[],
  globals?: Readonly<Record<string, Mat4>>,
  root?: string,
) {
  if (!globals) return flatten(input as readonly Features[])
  if (!root || !Object.hasOwn(globals, root)) throw RangeError('search.root')
  return flatten(
    keys(input as readonly string[]).map((id) => {
      if (!Object.hasOwn(globals, id)) throw RangeError('search.joint')
      const local = transform.relative(globals[root], globals[id])
      return [...local.slice(12, 15), ...local.slice(0, 3), ...local.slice(4, 7)]
    }),
  )
}
function trajectory(groups: readonly Features[]): number[]
/** Express an ordered series of future world-space points in the current root frame. */
function trajectory(points: readonly Vec3[], root: Mat4): number[]
function trajectory(groups: readonly Features[], root?: Mat4) {
  if (!root) return flatten(groups)
  const inverse = transform.inverse(root)
  return flatten((groups as readonly Vec3[]).map((point) => transform.applyPoint(inverse, point)))
}
/** Build immutable exact search indexes. */
export const motionDatabase = { define, add, index }
/** Extract and weight ordered motion features. */
export const motionFeature = { weight, normalize, pose, trajectory, velocity, contact }
/** Rank and select contact-compatible motions. */
export const motionSearch = {
  search,
  rank,
  filter,
  distance,
  continuity,
  query: rank,
  nearest,
  select: nearest,
}
