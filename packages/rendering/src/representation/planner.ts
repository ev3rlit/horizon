import { observation } from '../engine'
import { spaceProjection, type Bounds, type SpaceEye } from '../far/space/hierarchy'
import { freeze, same } from '../ir/data'
import { fail } from '../ir/fault'
import { requirement, type Program, type Supply } from './contract'

/** A page ID is a verified content/format key in the current authorized device pool. */
export type PageCost = Readonly<{
  id: string
  output?: string
  bytes: number
  ready: boolean
  readBytes?: number
  hostBytes?: number
  uploadBytes?: number
}>
export type Measurement = Readonly<{ cpuMs: number; gpuMs: number; setupMs: number; profile: string }>
export type Route = Readonly<{
  offer: string
  pages?: readonly PageCost[]
  workBytes?: number
  /** Direct packing this boundary. Page transfers are charged separately, once per identity. */
  uploadBytes?: number
  hostBytes?: number
  measurement?: Measurement
  /** Activated implementations, not adapter capabilities alone. */
  features?: readonly string[]
  /** Evidence for a prepared, version-dependent route. Absent for direct pinned evaluation. */
  version?: Version
  /** Discontinuous geometry, near-plane clipping and scale affect the projected bound. */
  projection?: { bounds: Bounds; scale: number }
}>
export type Consumer = Readonly<{
  id: string
  demand: string
  routes: readonly Route[]
  eye?: SpaceEye
  previous?: string
  remaining?: number
  deadline?: number
  waited?: number
}>
export type Budget = Readonly<{
  deviceBytes: number
  hostBytes?: number
  readBytes?: number
  uploadBytes?: number
  cpuMs?: number
  gpuMs?: number
  /** Same monotone boundary clock as consumer.deadline. */
  now?: number
  profile?: string
  bottleneck?: 'cpuMs' | 'gpuMs'
  features?: readonly string[]
  /** Measured switching is opt-in. */
  automatic?: boolean
  searchLimit?: number
}>
export function version(read: observation.Observation) {
  return {
    scope: read.scope,
    generation: read.generation,
    revision: read.revision,
    at: read.at,
    clock: read.producerClock,
    origin: read.originRevision,
    frame: read.frameOfReference,
    source: read.source,
  }
}
export type Version = ReturnType<typeof version>

type Option = { route: Route; known: boolean; ready: boolean; rank: number }
type Row = { request: Consumer; options: Option[] }
type Cost = {
  deviceBytes: number
  hostBytes: number
  readBytes: number
  uploadBytes: number
  cpuMs: number | null
  gpuMs: number | null
}
type PickSet = {
  choices: { consumer: string; offer: string }[]
  cost: Cost
  pages: PageCost[]
  score: number
  rank: number
}
export type Rejection = {
  consumer: string
  offer: string
  reasons: readonly observation.Mismatch[] | readonly string[]
}
const valid = (v: number) => Number.isFinite(v) && v >= 0
const integer = (v: number) => Number.isSafeInteger(v) && v >= 0
const lexical = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)
const invalid = (id: string): never =>
  fail('representation', [id], 'Invalid or inconsistent planning input.', {}, 'runtime')

function projected(s: Supply, r: Route, eye?: SpaceEye): Supply {
  if (!r.projection) return s
  const { scale, bounds } = r.projection
  if (!valid(scale) || scale === 0 || !valid(bounds.radius) || !bounds.center.every(Number.isFinite))
    invalid(r.offer)
  const e = s.bounds?.edgeM
  const { edgePx: _old, ...boundsOnly } = s.bounds ?? {}
  if (!eye || !e) return { ...s, bounds: boundsOnly }
  const value = spaceProjection(eye)(bounds).errorPx(e.value * scale)
  return { ...s, bounds: { ...boundsOnly, ...(valid(value) && { edgePx: { value, proof: e.proof } }) } }
}

function within(c: Cost, b: Budget) {
  return (
    c.deviceBytes <= b.deviceBytes &&
    c.hostBytes <= (b.hostBytes ?? Infinity) &&
    c.readBytes <= (b.readBytes ?? Infinity) &&
    c.uploadBytes <= (b.uploadBytes ?? Infinity) &&
    (b.cpuMs === undefined || (c.cpuMs !== null && c.cpuMs <= b.cpuMs)) &&
    (b.gpuMs === undefined || (c.gpuMs !== null && c.gpuMs <= b.gpuMs))
  )
}

/** Exact for small connected groups. Larger searches keep the safe first cut as an incumbent. */
function search(rows: Row[], budget: Budget, now: boolean, previous?: PickSet) {
  const options = rows.map((row) => row.options.filter((o) => !now || o.ready))
  if (options.some((list) => list.length === 0))
    return { selected: undefined, visited: 0, truncated: false }
  const index = rows.map(() => 0)
  const axis = budget.bottleneck ?? 'gpuMs'
  const automatic = !!budget.automatic && options.every((a) => a.every((o) => o.known))
  const limit = budget.searchLimit ?? 256
  const priorPages = previous?.pages ?? []
  let selected: PickSet | undefined,
    visited = 0,
    more = true
  while (more && visited < limit) {
    visited++
    const pages = new Map<string, PageCost>()
    let work = 0,
      host = 0,
      uploadBytes = 0,
      cpu = 0,
      gpu = 0,
      setup = 0,
      known = true,
      rank = 0
    const choices = rows.map(({ request }, i) => {
      const option = options[i][index[i]],
        r = option.route
      for (const p of r.pages ?? []) pages.set(p.id, p)
      work += r.workBytes ?? 0
      uploadBytes += r.uploadBytes ?? 0
      host += r.hostBytes ?? 0
      known &&= option.known
      if (option.known) {
        cpu += r.measurement!.cpuMs
        gpu += r.measurement!.gpuMs
        if (previous && previous.choices[i].offer !== r.offer) setup += r.measurement!.setupMs
      }
      rank += option.rank
      return { consumer: request.id, offer: r.offer }
    })
    const unique = [...pages.values()]
    const readBytes = unique.reduce((n, p) => n + (p.ready ? 0 : (p.readBytes ?? p.bytes)), 0)
    for (const p of unique) if (!p.ready) uploadBytes += p.uploadBytes ?? p.bytes
    // Simultaneously live during preparation. Never evict a current reader to fit the next cut.
    for (const p of priorPages) pages.set(p.id, p)
    const deviceBytes = work + [...pages.values()].reduce((n, p) => n + p.bytes, 0)
    host += [...pages.values()].reduce((n, p) => n + (p.hostBytes ?? 0), 0)
    const cost = {
      deviceBytes,
      hostBytes: host,
      readBytes,
      uploadBytes,
      cpuMs: known ? cpu : null,
      gpuMs: known ? gpu : null,
    }
    const score = automatic ? (axis === 'cpuMs' ? cpu : gpu) : rank
    const changed = previous ? choices.filter((c, i) => c.offer !== previous.choices[i].offer) : []
    const remaining = rows.reduce(
      (n, row, i) =>
        previous?.choices[i].offer === choices[i].offer ? n : Math.min(n, row.request.remaining ?? 1),
      Infinity,
    )
    const before = previous?.cost[axis]
    const worth =
      !changed.length ||
      (automatic &&
        before != null &&
        (before - score) * remaining > setup + Number.EPSILON * Math.max(1, setup) * 8)
    if (
      worth &&
      within(cost, budget) &&
      (!selected ||
        score < selected.score ||
        (score === selected.score &&
          (rank < selected.rank || (rank === selected.rank && deviceBytes < selected.cost.deviceBytes))))
    ) {
      selected = { choices, cost, pages: unique, score, rank }
    }
    more = false
    for (let i = index.length - 1; i >= 0; i--) {
      if (++index[i] < options[i].length) {
        more = true
        break
      }
      index[i] = 0
    }
  }
  return { selected, visited, truncated: more }
}

/** Plan one atomic set of readers. No evaluation, I/O or history changes occur here. */
export function plan(
  program: Program,
  read: observation.Observation,
  consumers: readonly Consumer[],
  budget: Budget,
) {
  if (!observation.valid(read)) fail('authority', [], 'Expired observation.', {}, 'runtime')
  if (
    !consumers.length ||
    !integer(budget.deviceBytes) ||
    ![budget.hostBytes, budget.readBytes, budget.uploadBytes, budget.now].every(
      (x) => x === undefined || integer(x),
    ) ||
    ![budget.cpuMs, budget.gpuMs].every((x) => x === undefined || valid(x)) ||
    (budget.searchLimit !== undefined && (!integer(budget.searchLimit) || budget.searchLimit < 81))
  )
    invalid('budget')
  const rejects: Rejection[] = [],
    stamp = version(read)
  const catalog = new Map(program.offers.map((o) => [o.id, o]))
  const policies = new Map(program.source.demands.map((d) => [d.id, d]))
  const ids = new Set<string>()
  const shared = new Map<string, PageCost>()
  const rows = [...consumers]
    .sort((a, b) => lexical(a.id, b.id))
    .map((request) => {
      const { id } = request
      const d = policies.get(request.demand) ?? invalid(id)
      if (
        !id ||
        ids.has(id) ||
        ![request.remaining, request.deadline, request.waited].every(
          (n) => n === undefined || integer(n),
        )
      )
        invalid(id)
      ids.add(id)
      const seen = new Set<string>()
      const options: Option[] = []
      for (const [i, r] of request.routes.entries()) {
        const offer = catalog.get(r.offer) ?? invalid(id)
        // Never expose or schedule inaccessible alternatives, even in diagnostics.
        if (!offer.fields.every((f) => read.permittedFields.includes(f))) continue
        if (seen.has(r.offer)) invalid(id)
        seen.add(r.offer)
        const reject = (reasons: Rejection['reasons']) =>
          rejects.push({ consumer: id, offer: r.offer, reasons })
        if (r.version && !same(r.version, stamp)) {
          reject(['revision'])
          continue
        }
        if (r.features?.some((f) => !budget.features?.includes(f))) {
          reject(['unsupported'])
          continue
        }
        const result = observation.match(
          requirement(d),
          projected(offer.supply, r, request.eye),
          read.quality === 'hold' ? 1 : 0,
        )
        if (!result.ok) {
          reject(result.reasons)
          continue
        }
        if ((r.pages?.length ?? 0) > 0 && !r.version) {
          reject(['unversioned'])
          continue
        }
        for (const p of r.pages ?? []) {
          if (
            !p.id ||
            p.output === '' ||
            !integer(p.bytes) ||
            !integer(p.uploadBytes ?? 0) ||
            !integer(p.hostBytes ?? 0) ||
            !integer(p.readBytes ?? 0) ||
            typeof p.ready !== 'boolean' ||
            (shared.has(p.id) && !same(shared.get(p.id), p))
          )
            invalid(id)
          shared.set(p.id, p)
        }
        const m = r.measurement
        if (
          !integer(r.workBytes ?? 0) ||
          !integer(r.uploadBytes ?? 0) ||
          !integer(r.hostBytes ?? 0) ||
          (m && (![m.cpuMs, m.gpuMs, m.setupMs].every(valid) || !m.profile))
        )
          invalid(id)
        const ready = !r.pages?.some((p) => !p.ready)
        if (
          request.deadline !== undefined &&
          budget.now !== undefined &&
          (budget.now > request.deadline || (!ready && budget.now === request.deadline))
        ) {
          reject(['deadline'])
          continue
        }
        options.push({
          route: r,
          known: !!m && m.profile === budget.profile,
          ready,
          rank: r.offer === request.previous ? 0 : i + 1,
        })
      }
      options.sort((a, b) => a.rank - b.rank || lexical(a.route.offer, b.route.offer))
      return { request, options }
    })
  const prior = rows.every((row) => row.request.previous !== undefined)
    ? search(
        rows.map((row) => ({
          ...row,
          options: row.options.filter((o) => o.route.offer === row.request.previous),
        })),
        budget,
        true,
      ).selected
    : undefined
  const current = search(rows, budget, true, prior)
  const desired = search(rows, budget, false, current.selected)
  const chosen = current.selected,
    next = desired.selected ?? chosen
  const pending = new Map<
    string,
    { page: PageCost; deadline: number; waited: number; users: string[] }
  >()
  next?.choices.forEach(({ consumer, offer }, i) => {
    const { request, options } = rows[i]
    const r = options.find((o) => o.route.offer === offer)!.route
    for (const p of r.pages ?? []) {
      if (p.ready) continue
      const entry = pending.get(p.id) ?? {
        page: p,
        deadline: Number.MAX_SAFE_INTEGER,
        waited: 0,
        users: [],
      }
      entry.deadline = Math.min(entry.deadline, request.deadline ?? Number.MAX_SAFE_INTEGER)
      entry.waited = Math.max(entry.waited, request.waited ?? 0)
      if (!entry.users.includes(consumer)) entry.users.push(consumer)
      pending.set(p.id, entry)
    }
  })
  const needs = [...pending.values()].sort(
    (a, b) => a.deadline - b.deadline || b.waited - a.waited || lexical(a.page.id, b.page.id),
  )
  const truncated = current.truncated || desired.truncated
  const status = chosen ? 'ready' : next ? 'waiting' : truncated ? 'searchLimit' : 'unsatisfied'
  return freeze(
    structuredClone({
      program: program.hash,
      version: stamp,
      status,
      current: chosen ?? null,
      desired: next ?? null,
      needs,
      reason: needs.length ? (chosen ? 'saving' : 'quality') : null,
      rejected: rejects,
      visited: current.visited + desired.visited,
      truncated,
    }),
  )
}
export type Decision = ReturnType<typeof plan>
