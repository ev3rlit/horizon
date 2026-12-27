/** Author immutable joint hierarchies and query them by stable key. @module */
import {
  transform,
  quat,
  requireSpatial as check,
  type TRS,
  type Mat4,
  type Vec3,
  type Plane,
  type Quat,
} from 'everlight-engine/spatial'

export type Joint = Readonly<{
  key: string
  parent: string | null
  rest: TRS
  label?: string
  roles?: readonly string[]
  tags?: readonly string[]
  socket?: TRS
  virtual?: boolean
}>
export type Skeleton = Readonly<{
  space: string
  revision: string
  joints: readonly Joint[]
  rows: Readonly<Record<string, number>>
  keys: readonly string[]
  signature: string
}>
type Resolved = Readonly<{ skeleton: Skeleton; globals: Readonly<Record<string, Mat4>> }>
const zero: Vec3 = [0, 0, 0]
function complete(value: Partial<TRS>): TRS {
  const { translation = zero, rotation = quat.identity(), scale = [1, 1, 1] } = value
  transform.trs(translation, rotation, scale)
  return Object.freeze({
    translation: Object.freeze([...translation] as const),
    rotation: Object.freeze([...rotation] as const),
    scale: Object.freeze([...scale] as const),
  })
}
/** Declare a joint with a parent key and optional rest TRS. Use null for a root. */
function create(key: string, parent: string | null, rest: Partial<TRS> = {}): Joint {
  return { key, parent, rest: complete(rest) }
}
/** Build a parent-first hierarchy of up to 512 joints. Keys must be unique and parents acyclic. */
function define(space: string, parts: readonly Joint[], revision = '1'): Skeleton {
  check(space && revision && parts.length > 0 && parts.length <= 512, 'animation.skeleton')
  const entries = new Map<string, Joint>()
  for (const [i, j] of parts.entries()) {
    check(
      typeof j.key === 'string' && j.key.length > 0 && !entries.has(j.key),
      'animation.duplicate',
      'joints',
      i,
      'key',
    )
    entries.set(
      j.key,
      Object.freeze({
        ...j,
        rest: complete(j.rest),
        ...(j.roles && { roles: Object.freeze([...j.roles]) }),
        ...(j.tags && { tags: Object.freeze([...j.tags]) }),
        ...(j.socket && { socket: complete(j.socket) }),
      }),
    )
  }
  const pending = new Set<string>(),
    rows = new Map<string, number>(),
    joints: Joint[] = []
  function visit(k: string) {
    if (rows.has(k)) return
    const row = entries.get(k)
    check(row, 'animation.parent', k)
    check(!pending.has(k), 'animation.cycle', k)
    pending.add(k)
    if (row.parent !== null) visit(row.parent)
    pending.delete(k)
    rows.set(k, joints.length)
    joints.push(row)
  }
  Array.from(entries.keys()).sort().forEach(visit)
  const signature = JSON.stringify(
    joints.map((j) => [j.key, j.parent, j.rest, j.virtual ?? false, j.socket, j.roles, j.tags]),
  )
  return Object.freeze({
    space,
    revision,
    joints: Object.freeze(joints),
    keys: Object.freeze([...rows.keys()]),
    rows: Object.freeze(Object.fromEntries(rows)),
    signature,
  })
}
/** Read a joint by its stable key and reject unknown keys. */
function get(key: string, s: Skeleton) {
  check(Object.hasOwn(s.rows, key), 'animation.joint', key)
  return s.joints[s.rows[key]]
}
/** Collect matching joint keys in deterministic parent-first order. */
function select(predicate: (j: Joint) => boolean, s: Skeleton) {
  return s.joints.filter(predicate).map((j) => j.key)
}
/** Read the parent key, returning null for a root. */
function parent(k: string, s: Skeleton) {
  return get(k, s).parent
}
/** List direct children without including deeper descendants. */
function children(k: string, s: Skeleton) {
  get(k, s)
  return select((j) => j.parent === k, s)
}
/** Walk from the immediate parent to the root, excluding the starting joint. */
function ancestors(k: string, s: Skeleton) {
  const keys: string[] = []
  for (let p = parent(k, s); p !== null; p = parent(p, s)) keys.push(p)
  return keys
}
/** Collect the entire subtree below a joint, excluding the joint itself. */
function descendants(k: string, s: Skeleton) {
  get(k, s)
  return select((j) => ancestors(j.key, s).includes(k), s)
}
/** Trace the unique path through a common ancestor. Disconnected roots have no path. */
function path(a: string, b: string, s: Skeleton) {
  const left = [a, ...ancestors(a, s)],
    right = [b, ...ancestors(b, s)]
  const common = left.find((k) => right.includes(k))
  check(common, 'animation.disconnected', a, b)
  return [...left.slice(0, left.indexOf(common) + 1), ...right.slice(0, right.indexOf(common)).reverse()]
}
function position(k: string, g: Resolved) {
  get(k, g.skeleton)
  return transform.applyPoint(g.globals[k], zero)
}
/** Measure direct separation or the accumulated length along the joint path. */
function distance(a: string, b: string, metric: 'direct' | 'chain', g: Resolved): number {
  if (metric === 'chain') {
    const keys = path(a, b, g.skeleton)
    return keys.slice(1).reduce((sum, k, i) => sum + distance(keys[i], k, 'direct', g), 0)
  }
  const x = position(a, g),
    y = position(b, g)
  return Math.hypot(...x.map((v, i) => v - y[i]))
}
/** Resolve selections against joint keys, independent of declaration order. */
export const joint = {
  /** Read a joint by its stable key and reject unknown keys. */
  get,
  /** Collect matching joint keys in deterministic parent-first order. */
  select,
  /** Read the parent key, returning null for a root. */
  parent,
  /** List direct children without including deeper descendants. */
  children,
  /** Walk from the immediate parent to the root, excluding the starting joint. */
  ancestors,
  /** Collect the entire subtree below a joint, excluding the joint itself. */
  descendants,
  /** Trace the unique path through a common ancestor. Disconnected roots have no path. */
  path,
  /** Measure direct separation or the accumulated length along the joint path. */
  distance,
  /** Find all matching display names, using the key when no label is present. */
  byName: (label: string, s: Skeleton) => select((j) => (j.label ?? j.key) === label, s),
  /** Find every joint carrying a role without silently resolving ambiguous matches. */
  byRole: (role: string, s: Skeleton) => select((j) => j.roles?.includes(role) ?? false, s),
  /** Find all joints tagged with a supplied category. */
  byTag: (tag: string, s: Skeleton) => select((j) => j.tags?.includes(tag) ?? false, s),
  /** Count ancestors, assigning depth zero to roots. */
  depth: (key: string, s: Skeleton) => ancestors(key, s).length,
  /** Return the root of the branch containing a joint. */
  root: (key: string, s: Skeleton) => ancestors(key, s).at(-1) ?? key,
  /** List all joints with no direct children. */
  leaves: (s: Skeleton) => select((j) => !s.joints.some((c) => c.parent === j.key), s),
  /** Select a directed path from an ancestor to a descendant. */
  chain: (a: string, b: string, s: Skeleton) => {
    check(a === b || ancestors(b, s).includes(a), 'animation.chain', a, b)
    return path(a, b, s)
  },
  /** Find the closest resolved joint using the supplied metric, breaking ties by key. */
  nearest: (p: Vec3, metric: (a: Vec3, b: Vec3) => number, g: Resolved) => {
    check(p.every(Number.isFinite), 'animation.point')
    let closest: string | undefined
    let distance = Infinity
    for (const key of g.skeleton.keys) {
      const d = metric(p, position(key, g))
      check(d >= 0 && Number.isFinite(d), 'animation.metric', key)
      if (d < distance || (d === distance && closest !== undefined && key < closest)) {
        closest = key
        distance = d
      }
    }
    check(closest !== undefined, 'animation.skeleton')
    return closest
  },
  /** Look up a symmetric key and verify that the mapping reverses itself. */
  symmetry: (key: string, pairs: Readonly<Record<string, string>>) => {
    check(Object.hasOwn(pairs, key) && pairs[pairs[key]] === key, 'animation.symmetry', key)
    return pairs[key]
  },
}
function globals(s: Skeleton) {
  const m: Record<string, Mat4> = Object.create(null)
  for (const { key, parent, rest: r } of s.joints) {
    const x = transform.trs(r.translation, r.rotation, r.scale)
    m[key] = parent === null ? x : transform.compose(m[parent], x)
  }
  return m
}
function edit(s: Skeleton, parts: readonly Joint[]) {
  return define(s.space, parts, s.revision + '+')
}
function replace(k: string, change: Partial<Joint>, s: Skeleton) {
  get(k, s)
  return edit(
    s,
    s.joints.map((j) => (j.key === k ? { ...j, ...change } : j)),
  )
}
/** Change a parent while preserving local or resolved transforms. Resolved preservation rejects shear. */
function reparent(k: string, p: string | null, keep: 'local' | 'resolved' | Resolved, s: Skeleton) {
  if (p !== null) get(p, s)
  if (keep === 'local') return replace(k, { parent: p }, s)
  if (typeof keep === 'object') check(same(s, keep.skeleton), 'animation.skeletonMismatch')
  const g = keep === 'resolved' ? globals(s) : keep.globals
  return replace(
    k,
    { parent: p, rest: transform.local(p === null ? g[k] : transform.relative(g[p], g[k])) },
    s,
  )
}
/** Scale joint and socket translations by the same positive factor. */
function scale(factor: number, s: Skeleton) {
  check(Number.isFinite(factor) && factor > 0, 'animation.scale')
  const resize = (r: TRS): TRS => ({
    ...r,
    translation: [r.translation[0] * factor, r.translation[1] * factor, r.translation[2] * factor],
  })
  return edit(
    s,
    s.joints.map((j) => ({ ...j, rest: resize(j.rest), ...(j.socket && { socket: resize(j.socket) }) })),
  )
}
/** Compare skeleton space, revision and structural signature. */
function same(a: Skeleton, b: Skeleton) {
  return a === b || (a.space === b.space && a.revision === b.revision && a.signature === b.signature)
}
/** Attach a single-root fragment under a parent with an optional key prefix and offset. */
function branch(p: string, part: Skeleton, s: Skeleton, prefix = '', offset?: TRS) {
  get(p, s)
  check(
    part.space === s.space && part.joints.filter((j) => j.parent === null).length === 1,
    'animation.attachment',
  )
  const first = offset && transform.trs(offset.translation, offset.rotation, offset.scale)
  return edit(s, [
    ...s.joints,
    ...part.joints.map((j) => ({
      ...j,
      key: prefix + j.key,
      parent: j.parent === null ? p : prefix + j.parent,
      ...(first &&
        j.parent === null && {
          rest: transform.local(
            transform.compose(first, transform.trs(j.rest.translation, j.rest.rotation, j.rest.scale)),
          ),
        }),
    })),
  ])
}
/** Extract joints with ancestors or preserve resolved transforms at newly exposed roots. */
function extract(keys: readonly string[], closure: 'ancestors' | 'resolved', s: Skeleton) {
  const selected = new Set(keys)
  const g = globals(s)
  for (const k of keys) {
    get(k, s)
    if (closure === 'ancestors') for (const a of ancestors(k, s)) selected.add(a)
  }
  return edit(
    s,
    s.joints
      .filter((j) => selected.has(j.key))
      .map((j) =>
        j.parent !== null && !selected.has(j.parent)
          ? { ...j, parent: null, rest: transform.local(g[j.key]) }
          : j,
      ),
  )
}
/** Keep all socket owners, requested outputs and their complete chains.
 * Null means a removed row, never an implicit reassignment of a skin influence. */
function reduce(keep: readonly string[], s: Skeleton, required: readonly string[] = []) {
  const outputs = new Set([...keep, ...required, ...select((j) => !!j.socket, s)])
  check(outputs.size > 0, 'animation.emptyReduction')
  const selected = new Set(outputs)
  for (const key of outputs) for (const ancestor of ancestors(key, s)) selected.add(ancestor)
  const removed = s.keys.filter((key) => !selected.has(key))
  const reduced = removed.length
    ? edit(
        s,
        s.joints.filter((j) => selected.has(j.key)),
      )
    : s
  return {
    skeleton: reduced,
    map: Object.fromEntries(s.keys.map((key) => [key, selected.has(key) ? key : null])),
    oldToNew: s.keys.map((key) => (selected.has(key) ? reduced.rows[key] : null)),
    newToOld: reduced.keys.map((key) => s.rows[key]),
    loss: {
      removed,
      roles: removed.flatMap((key) => (get(key, s).roles ?? []).map((role) => ({ key, role }))),
    },
  }
}
/** Resample a simple branch by rest arc length and retain the two endpoint keys.
 * The returned correspondence is indexed by new key and names source joints. */
function resample(keys: readonly string[], n: number, s: Skeleton, prefix = keys[0] + '/sample/') {
  check(
    keys.length >= 2 && Number.isInteger(n) && n >= 2 && s.keys.length - keys.length + n <= 512,
    'animation.resample',
  )
  const g = globals(s)
  const arc = [0]
  for (const [i, k] of keys.entries()) {
    const j = get(k, s)
    if (!i) continue
    check(j.parent === keys[i - 1], 'animation.chain', k)
    if (i < keys.length - 1)
      check(
        children(k, s).length === 1 && !j.socket && !j.roles?.length && !j.tags?.length && !j.virtual,
        'animation.orphan',
        k,
      )
    const d = distance(keys[i - 1], k, 'direct', { skeleton: s, globals: g })
    check(d > 0, 'animation.zeroLength', k)
    arc.push(arc[i - 1] + d)
  }
  const total = arc.at(-1)!,
    nodes: Joint[] = [get(keys[0], s)]
  type Contribution = { key: string; weight: number }
  const correspondence: Record<string, Contribution[]> = Object.create(null)
  correspondence[keys[0]] = [{ key: keys[0], weight: 1 }]
  let previous = g[keys[0]],
    actual = 0
  for (let i = 1; i < n; i++) {
    const u = total * (i / (n - 1)),
      index = arc.findIndex((d) => d >= u)
    const t = (u - arc[index - 1]) / (arc[index] - arc[index - 1]),
      a = keys[index - 1],
      b = keys[index]
    const at = i === n - 1 ? g[b] : transform.interpolate(g[a], g[b], t)
    const rest = transform.local(transform.relative(previous, at)),
      key = i === n - 1 ? b : prefix + i
    const p = nodes.at(-1)!.key
    nodes.push(i === n - 1 ? { ...get(key, s), parent: p, rest } : create(key, p, rest))
    const before = transform.applyPoint(previous, zero),
      after = transform.applyPoint(at, zero)
    actual += Math.hypot(...before.map((x, j) => x - after[j]))
    correspondence[key] = [
      { key: a, weight: 1 - t },
      { key: b, weight: t },
    ].filter((x) => x.weight > 0)
    previous = at
  }
  return {
    skeleton: edit(s, [...s.joints.filter((j) => !keys.includes(j.key)), ...nodes]),
    correspondence,
    arcLength: total,
    lengthError: Math.abs(total - actual),
  }
}
/** Build a parent-first skeleton. Frame names identify metre-based spaces. */
export const skeleton = {
  /** Build a parent-first hierarchy of up to 512 joints. Keys must be unique and parents acyclic. */
  define,
  /** Declare a joint with a parent key and optional rest TRS. Use null for a root. */
  joint: create,
  /** Compare skeleton space, revision and structural signature. */
  same,
  /** Attach a single-root fragment under a parent with an optional key prefix and offset. */
  branch,
  /** Scale joint and socket translations by the same positive factor. */
  scale,
  /** Change a parent while preserving local or resolved transforms. Resolved preservation rejects shear. */
  reparent,
  /** Extract joints with ancestors or preserve resolved transforms at newly exposed roots. */
  extract,
  /** Reduce a hierarchy while preserving sockets, required outputs and ancestors. Removed keys map to null. */
  reduce,
  /** Resample a simple rest chain by arc length and report correspondence and length error. */
  resample,
  /** Rebuild the hierarchy and check that its signature still represents its contents. */
  validate: (s: Skeleton) => {
    const validated = define(s.space, s.joints, s.revision)
    check(validated.signature === s.signature, 'animation.revision')
    return validated
  },
  /** Attach a prefixed fragment at the parent joint's socket offset. */
  attach: (p: string, part: Skeleton, s: Skeleton, prefix: string) =>
    branch(p, part, s, prefix, get(p, s).socket),
  /** Append a fixed-spacing chain with generated keys and an end role. */
  chain: (prefix: string, n: number, spacing: Vec3, s: Skeleton, p: string | null = null) => {
    check(Number.isInteger(n) && n > 0 && s.joints.length + n <= 512, 'animation.chain')
    return edit(s, [
      ...s.joints,
      ...Array.from({ length: n }, (_, i) => ({
        ...create(prefix + i, i ? prefix + (i - 1) : p, { translation: spacing }),
        ...(i === n - 1 && { roles: ['end'] }),
      })),
    ])
  },
  /** Combine complete skeletons in one space and recheck key uniqueness. */
  merge: (parts: readonly Skeleton[]) => {
    check(parts.length && parts.every((p) => p.space === parts[0].space), 'animation.space')
    return define(
      parts[0].space,
      parts.flatMap((p) => p.joints),
    )
  },
  /** Change a joint's display label while preserving its key and revision. */
  rename: (k: string, label: string, s: Skeleton) =>
    define(
      s.space,
      s.joints.map((j) => (j === get(k, s) ? { ...j, label } : j)),
      s.revision,
    ),
  /** Replace a joint's local rest rotation and advance the skeleton revision. */
  orient: (k: string, q: Quat, s: Skeleton) =>
    replace(k, { rest: { ...get(k, s).rest, rotation: q } }, s),
  /** Add a semantic role to a joint without duplicating it. */
  role: (k: string, role: string, s: Skeleton) =>
    replace(k, { roles: [...new Set([...(get(k, s).roles ?? []), role])] }, s),
  /** Define a local attachment transform distinct from the joint's rest transform. */
  socket: (k: string, offset: Partial<TRS>, s: Skeleton) => replace(k, { socket: complete(offset) }, s),
  /** Replace selected rest transforms and advance the skeleton revision. */
  rest: (locals: Readonly<Record<string, TRS>>, s: Skeleton) => {
    for (const k of Object.keys(locals)) get(k, s)
    return edit(
      s,
      s.joints.map((j) => (Object.hasOwn(locals, j.key) ? { ...j, rest: locals[j.key] } : j)),
    )
  },
  /** Add a derived attachment joint that cannot own a solver variable. */
  virtualJoint: (key: string, parent: string, offset: Partial<TRS>, s: Skeleton) =>
    edit(s, [...s.joints, { ...create(key, parent, offset), virtual: true }]),
  /** Separate a subtree at its resolved rest transform and report its former parent. */
  detach: (key: string, s: Skeleton) => {
    const keys = [key, ...descendants(key, s)],
      remaining = s.keys.filter((k) => !keys.includes(k))
    return {
      part: extract(keys, 'resolved', s),
      remaining: remaining.length ? extract(remaining, 'resolved', s) : null,
      parent: parent(key, s),
    }
  },
  /** Remove a leaf, drop its subtree or preserve child placements by reparenting. */
  remove: (key: string, policy: 'leaf' | 'reparent' | 'subtree', s: Skeleton) => {
    const p = parent(key, s),
      kids = children(key, s)
    check(policy !== 'leaf' || !kids.length, 'animation.orphan', key)
    if (policy === 'reparent') for (const child of kids) s = reparent(child, p, 'resolved', s)
    const removed = new Set([key, ...descendants(key, s)])
    return edit(
      s,
      s.joints.filter((j) => !removed.has(j.key)),
    )
  },
  /** Split a hierarchy edge while preserving the existing child's resolved rest transform. */
  insert: (child: string, node: Joint, s: Skeleton) => {
    const row = get(child, s)
    check(row.parent === node.parent, 'animation.edge', child)
    const rest = transform.local(
      transform.relative(
        transform.trs(node.rest.translation, node.rest.rotation, node.rest.scale),
        transform.trs(row.rest.translation, row.rest.rotation, row.rest.scale),
      ),
    )
    return edit(s, [node, ...s.joints.map((j) => (j === row ? { ...j, parent: node.key, rest } : j))])
  },
  /** Reflect rest transforms and socket offsets through a reversible key pairing. */
  mirror: (plane: Plane, pairs: Readonly<Record<string, string>>, s: Skeleton) => {
    const a = transform.reflect(plane),
      b = transform.reflect({ ...plane, offset: 0 })
    return edit(
      s,
      s.joints.map((j) => {
        const mirror = (r: TRS, root = false) =>
          transform.local(
            transform.compose(
              root ? a : b,
              transform.compose(transform.trs(r.translation, r.rotation, r.scale), b),
            ),
          )
        return {
          ...j,
          key: joint.symmetry(j.key, pairs),
          parent: j.parent === null ? null : joint.symmetry(j.parent, pairs),
          rest: mirror(j.rest, j.parent === null),
          ...(j.socket && { socket: mirror(j.socket) }),
        }
      }),
    )
  },
}
