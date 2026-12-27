/** Surface-bound guide curves. Simulation owns guide state, never a display LOD. @module */
import {
  add,
  cross,
  dot,
  domain,
  geometry,
  mul,
  reject,
  sub,
  unit,
  vector,
  type Anchor,
  type Geometry,
  type Vector,
  type Vectors,
} from 'everlight-engine/geometry'

export type StrandRoot = Anchor & { id: string }
export type Guide = Readonly<{ root: StrandRoot; knots: Vectors; width: number; guideKey: string }>
export type Groom = Readonly<{ roots: readonly StrandRoot[]; curves: readonly Guide[] }>
type Table<T> = Readonly<Record<string, T>>
export type GuideState = Readonly<{ tick: number; guides: readonly Guide[]; velocities: Table<Vectors> }>
function positive(x: number) {
  if (!Number.isFinite(x) || x <= 0) reject('strand.range')
  return x
}
/** Attach a root to a nondegenerate face by barycentric coordinates. */
function root(
  face: string | number,
  bary: Vector,
  g: Geometry,
  id = JSON.stringify([g.key, face, bary]),
): StrandRoot {
  if (!id) reject('strand.root')
  const anchor = geometry.anchor(face, bary, 0, g)
  geometry.follow(anchor, g)
  return { ...anchor, id }
}
/** Guide knots are offsets in the tangent, normal and binormal basis at the root. */
function guide(root: StrandRoot, knots: Vectors, width = 0.001, guideKey = root.id): Guide {
  if (!guideKey || knots.length < 2 || Math.hypot(...knots[0]) !== 0) reject('strand.guide')
  const points = knots.map((v, i) => {
    const p = vector(v)
    if (i && Math.hypot(...sub(p, knots[i - 1])) <= 1e-12) reject('strand.segment', i)
    return p
  })
  return { root, knots: points, width: positive(width), guideKey }
}
/** Match unique guide keys to an equal number of named roots. */
function define(roots: readonly StrandRoot[], curves: readonly Guide[]): Groom {
  domain(roots.map((r) => r.id))
  const byId = new Map(roots.map((r) => [r.id, r]))
  domain(curves.map((c) => c.guideKey))
  if (
    roots.length !== curves.length ||
    new Set(curves.map((c) => c.root.id)).size !== roots.length ||
    curves.some((c) => {
      const r = byId.get(c.root.id)
      return (
        !r ||
        r.face !== c.root.face ||
        r.key !== c.root.key ||
        r.topology !== c.root.topology ||
        r.offset !== c.root.offset ||
        r.bary.some((v, i) => v !== c.root.bary[i])
      )
    })
  )
    reject('strand.missingGuide')
  return { roots: [...roots], curves: [...curves] }
}
/** Read deformed root positions and tangent frames from a compatible surface. */
function bind(anchors: readonly StrandRoot[], surface: Geometry) {
  domain(anchors.map((a) => a.id))
  return Object.fromEntries(
    anchors.map((a) => {
      const frame = geometry.follow(a, surface)
      const tangent = unit(geometry.triangle(surface, surface.faceKeys.indexOf(a.face)).u)
      return [
        a.id,
        { ...frame, tangent, binormal: cross(tangent, frame.normal), sample: surface.sample },
      ]
    }),
  )
}
/** Transform local knots into the current surface frames. */
function place(groom: Groom, surface: Geometry) {
  const frames = bind(groom.roots, surface)
  return groom.curves.map((c) => {
    const { position, tangent, binormal, normal } = frames[c.root.id]
    return {
      key: c.guideKey,
      width: c.width,
      positions: c.knots.map(([x, y, z]) =>
        add(position, add(mul(tangent, x), add(mul(normal, y), mul(binormal, z)))),
      ),
    }
  })
}
function random(seed: number, id: string, i: number) {
  if (!Number.isSafeInteger(seed)) reject('strand.seed')
  let state = seed ^ Math.imul(i, 0x9e3779b1)
  for (const c of id) state = Math.imul(state ^ c.charCodeAt(0), 16777619)
  state = Math.imul(state ^ (state >>> 16), 2246822519)
  return ((state ^ (state >>> 13)) >>> 0) / 4294967296
}
/** Blend equal-length guide arrays using normalized weights and a deterministic seed. */
function interpolate(
  guides: readonly Guide[],
  weights: readonly { root: StrandRoot; weights: Table<number> }[],
  seed: number,
) {
  const index = new Map(guides.map((c) => [c.guideKey, c]))
  domain(guides.map((c) => c.guideKey))
  const curves = weights.map(({ root, weights }) => {
    const items = Object.entries(weights).map(([k, w]) => {
      const g = index.get(k)
      if (!g || !Number.isFinite(w) || w < 0) reject('strand.missingGuide', k)
      return { g, w }
    })
    const first = items[0]?.g
    if (
      !first ||
      Math.abs(items.reduce((s, x) => s + x.w, 0) - 1) > 1e-9 ||
      items.some((x) => x.g.knots.length !== first.knots.length)
    )
      reject('strand.weights')
    const knots = first.knots.map((_, i) =>
      items.reduce((p, x) => add(p, mul(x.g.knots[i], x.w)), [0, 0, 0]),
    )
    const width = items.reduce((total, x) => total + x.g.width * x.w, 0)
    return guide(root, knots, width, root.id + '/' + random(seed, root.id, 0))
  })
  return define(
    curves.map((c) => c.root),
    curves,
  )
}
function update(groom: Groom, fn: (curve: Guide) => Vectors) {
  return define(
    groom.roots,
    groom.curves.map((c) => guide(c.root, fn(c), c.width, c.guideKey)),
  )
}
function arc(c: Guide) {
  let length = 0
  return c.knots.map((p, i) => (i === 0 ? 0 : (length += Math.hypot(...sub(p, c.knots[i - 1])))))
}
/** Rescale each guide to a positive target arc length. */
function length(profile: number, groom: Groom) {
  return update(groom, (c) => {
    const s = positive(profile) / arc(c).at(-1)!
    return c.knots.map((p) => mul(p, s))
  })
}
/** Assign a positive strand diameter. */
function width(diameter: number, groom: Groom) {
  return define(
    groom.roots,
    groom.curves.map((c) => ({ ...c, width: positive(diameter) })),
  )
}
/** Pull local guide offsets toward a designated representative. */
function clump(groups: Table<string>, amount: number, groom: Groom) {
  if (!(amount >= 0 && amount <= 1)) reject('strand.range')
  const byKey = new Map(groom.curves.map((g) => [g.guideKey, g]))
  return update(groom, (c) => {
    const leader = byKey.get(groups[c.guideKey])
    if (!leader || leader.knots.length !== c.knots.length) reject('strand.missingGuide')
    return c.knots.map((p, i) => add(mul(p, 1 - amount), mul(leader.knots[i], amount)))
  })
}
/** Cut guides at the requested arc length and report removed knots. */
function trim(limit: number, groom: Groom) {
  positive(limit)
  const value = update(groom, (c) => {
    const distance = arc(c)
    const i = distance.findIndex((d) => d >= limit)
    if (i < 0) return c.knots
    const t = (limit - distance[i - 1]) / (distance[i] - distance[i - 1])
    return [...c.knots.slice(0, i), add(c.knots[i - 1], mul(sub(c.knots[i], c.knots[i - 1]), t))]
  })
  return {
    value,
    kept: value.curves.map((c) => c.guideKey),
    removed: value.curves.map((c, i) => groom.curves[i].knots.length - c.knots.length),
  }
}
/** Add periodic radial offsets with positive pitch. */
function curl(pitch: number, radius: number, groom: Groom) {
  if (!Number.isFinite(radius) || radius < 0) reject('strand.radius')
  return update(groom, (c) => {
    const phases = arc(c).map((d) => (2 * Math.PI * d) / positive(pitch))
    return c.knots.map((p, i) =>
      add(p, [radius * (Math.cos(phases[i]) - 1), 0, radius * Math.sin(phases[i])]),
    )
  })
}
/** Perturb nonroot knots reproducibly by guide key. */
function frizz(seed: number, amount: number, groom: Groom) {
  if (!Number.isFinite(amount) || amount < 0) reject('strand.range')
  return update(groom, (c) =>
    c.knots.map((p, i) =>
      i
        ? add(
            p,
            [0, 1, 2].map((j) => amount * (random(seed, c.guideKey, i * 3 + j) - 0.5)),
          )
        : p,
    ),
  )
}
/** Blend guide offsets toward the local tangent-plane field. */
function comb(field: Table<Vector>, mask: Table<number>, groom: Groom) {
  return update(groom, (c) => {
    if (!Object.hasOwn(field, c.guideKey)) reject('strand.field')
    const k = c.guideKey,
      w = mask[k],
      v = vector(field[k])
    if (!(w >= 0 && w <= 1)) reject('strand.range')
    const tangent = unit([v[0], 0, v[2]]),
      distances = arc(c)
    return c.knots.map((p, i) => add(mul(p, 1 - w), mul(tangent, w * distances[i])))
  })
}
/** Select guides under a count budget while retaining mandatory roots. */
function lod(budget: number, importance: Table<number>, groom: Groom, required: readonly string[] = []) {
  const ids = new Set(domain(required))
  if (
    !Number.isInteger(budget) ||
    budget < ids.size ||
    required.some((id) => !groom.roots.some((r) => r.id === id))
  )
    reject('strand.budget')
  const score = (c: Guide) => importance[c.root.id] ?? 0
  if (groom.curves.some((c) => !Number.isFinite(score(c)))) reject('strand.score')
  const curves = [...groom.curves]
    .sort(
      (a, b) =>
        Number(ids.has(b.root.id)) - Number(ids.has(a.root.id)) ||
        score(b) - score(a) ||
        Number(a.root.id > b.root.id) - Number(a.root.id < b.root.id),
    )
    .slice(0, budget)
  return define(
    curves.map((c) => c.root),
    curves,
  )
}
type Sphere = Readonly<{ center: Vector; radius: number }>
// Intersect the segment-length sphere and the obstacle boundary on their common circle.
function deflect(parent: Vector, point: Vector, length: number, obstacle: Sphere, width: number) {
  const radius = positive(obstacle.radius) + width / 2
  const center = vector(obstacle.center)
  if (Math.hypot(...sub(point, center)) >= radius - 1e-12) return point
  const delta = sub(center, parent),
    distance = Math.hypot(...delta)
  if (distance + length < radius || distance < 1e-12) reject('strand.infeasible')
  const axis = unit(delta),
    u = (length * length + distance * distance - radius * radius) / (2 * distance)
  const dir = sub(point, parent)
  let lateral = sub(dir, mul(axis, dot(axis, dir)))
  if (Math.hypot(...lateral) <= 1e-12)
    lateral = cross(axis, Math.abs(axis[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0])
  return add(
    add(parent, mul(axis, u)),
    mul(unit(lateral), Math.sqrt(Math.max(0, length * length - u * u))),
  )
}
/** Advance guide particles with fixed roots, segment-length projection and optional spherical contacts. */
function simulate(
  previous: GuideState,
  acceleration: Vector,
  method: {
    tick: number
    dt: number
    damping: number
    substeps?: number
    iterations?: number
    spheres?: readonly Sphere[]
  },
): GuideState {
  if (
    !Number.isSafeInteger(method.tick) ||
    previous.tick + 1 !== method.tick ||
    !(method.damping >= 0 && method.damping <= 1)
  )
    reject('strand.tick')
  const { substeps = 1, iterations = 4, spheres = [] } = method
  if (
    !Number.isInteger(substeps) ||
    substeps < 1 ||
    substeps > 4 ||
    !Number.isInteger(iterations) ||
    iterations < 1 ||
    iterations > 8
  )
    reject('motion.stepBudget')
  const dt = positive(method.dt) / substeps,
    force = vector(acceleration),
    drag = (1 - method.damping) ** (1 / substeps)
  domain(previous.guides.map((g) => g.guideKey))
  const velocities = new Map<string, Vectors>()
  const guides = previous.guides.map((g) => {
    let old = previous.velocities[g.guideKey],
      knots = g.knots
    if (!old || old.length !== g.knots.length) reject('strand.state')
    const lengths = knots.map((v, i) => (i ? Math.hypot(...sub(v, knots[i - 1])) : 0))
    for (const sphere of spheres)
      if (
        Math.hypot(...sub(vector(sphere.center), knots[0])) <
        positive(sphere.radius) + g.width / 2 - 1e-12
      )
        reject('strand.rootCollision')
    for (let j = 0; j < substeps; j++) {
      const p: number[][] = [[0, 0, 0]],
        v: number[][] = [[0, 0, 0]]
      for (let i = 1; i < knots.length; i++) {
        const next = add(knots[i], mul(add(mul(vector(old[i]), drag), mul(force, dt)), dt))
        let x = add(p[i - 1], mul(unit(sub(next, p[i - 1])), lengths[i]))
        for (let pass = 0; pass < iterations; pass++) {
          let changed = false
          for (const sphere of spheres) {
            const candidate = deflect(p[i - 1], x, lengths[i], sphere, g.width)
            if (candidate !== x) {
              x = [...candidate]
              changed = true
            }
          }
          if (!changed) break
        }
        if (spheres.some((s) => Math.hypot(...sub(x, s.center)) + 1e-9 < s.radius + g.width / 2))
          reject('strand.collisionBudget')
        p.push(x)
        v.push(mul(sub(x, knots[i]), 1 / dt))
      }
      knots = p
      old = v
    }
    velocities.set(g.guideKey, old)
    return guide(g.root, knots, g.width, g.guideKey)
  })
  return { tick: method.tick, guides, velocities: Object.fromEntries(velocities) }
}
/** Report knot penetrations against local spheres including strand radii. */
function collide(spheres: readonly { center: Vector; radius: number }[], guides: readonly Guide[]) {
  return guides.flatMap((g) =>
    g.knots.flatMap((p, i) =>
      spheres.flatMap((s, j) => {
        const delta = sub(p, vector(s.center)),
          distance = Math.sqrt(dot(delta, delta)),
          depth = positive(s.radius) + g.width / 2 - distance
        return depth > 0
          ? [
              {
                guide: g.guideKey,
                knot: i,
                sphere: j,
                depth,
                normal: distance > 1e-12 ? unit(delta) : [1, 0, 0],
              },
            ]
          : []
      }),
    ),
  )
}
/** Bind, simulate and select guide curves independently of display density. */
export const strand = {
  root,
  guide,
  define,
  bind,
  place,
  interpolate,
  length,
  width,
  clump,
  curl,
  frizz,
  comb,
  trim,
  lod,
  simulate,
  collide,
}
