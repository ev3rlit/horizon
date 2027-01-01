/** Read-only world observations, spatial demand and resource residency.
 * @module
 */
import { snapshot } from '../cinematic/data.js'
import { fail, ok, type Result } from '../cinematic/result.js'
import { authorized, type Span, type Grant } from './grant.js'
import { attach, detach, projection, resolveRevision } from './revisions.js'
export {
  revise,
  rows,
  page,
  changes,
  type Projection,
  type Revision,
  type Changes,
} from './revisions.js'
export * from './pages.js'
export * from './assets.js'
export * from './match.js'
export * from './grant.js'
const tick = (n: number) => Number.isSafeInteger(n) && n >= 0

export type ObservationQuery = {
  source: 'live' | 'public' | 'take' | 'stage' | 'fork'
  scope: string
  generation: number
  revision: number
  at: number
  committedThrough: number
  values: Readonly<Record<string, unknown>>
  fields?: readonly string[]
  producerClock?: string
  frameOfReference?: string
  originRevision?: number
  dependencies?: Readonly<Record<string, readonly string[]>>
  latest?: number
}
export type Observation = Readonly<
  Omit<ObservationQuery, 'fields' | 'dependencies' | 'latest'> & {
    producerClock: string
    frameOfReference: string
    originRevision: number
    permittedFields: readonly string[]
    dependencies: readonly string[]
    quality: 'exact' | 'hold'
    validSpan: Span
    valid(): boolean
    release(): void
  }
>
const receipts = new WeakSet<object>()

/** Pin an immutable projection. Times are integer producer ticks, never display ticks. */
export function pin(q: ObservationQuery, grant: Grant): Result<Observation> {
  if (!authorized(grant) || q.scope !== grant.scope) return fail('authority')
  if (
    !['live', 'public', 'take', 'stage', 'fork'].includes(q.source) ||
    [q.producerClock, q.frameOfReference].some(
      (id) => id !== undefined && (typeof id !== 'string' || !id.trim()),
    ) ||
    !q.values ||
    typeof q.values !== 'object'
  )
    return fail('schema')
  if (q.generation !== grant.generation) return fail('generation')
  if (
    !tick(q.at) ||
    !tick(q.committedThrough) ||
    !tick(q.revision) ||
    !tick(q.originRevision ?? 0) ||
    q.at < grant.span[0] ||
    q.at >= grant.span[1]
  )
    return fail('range')
  if (q.at > q.committedThrough) return fail('future')
  const latest = q.latest ?? q.at
  if (!tick(latest) || latest < q.at || latest >= grant.span[1]) return fail('range')
  if (latest !== q.at && (!(q.source === 'live' || q.source === 'public') || latest - q.at > 1))
    return fail('notReady')
  const fields = Object.freeze([...new Set(q.fields ?? grant.fields)])
  if (fields.some((f) => !grant.fields.includes(f))) return fail('authority')
  const entries: [string, unknown][] = []
  const pending: number[] = []
  const revisions = new Map<string, NonNullable<ReturnType<typeof projection>>>()
  const deps = new Set<string>()
  for (const f of fields) {
    const d = Object.getOwnPropertyDescriptor(q.values, f)
    if (!d || !('value' in d)) return fail('missing', [f])
    try {
      const entry = projection(d.value)
      if (entry) {
        const s = entry.stamp
        if (s.scope !== q.scope || s.generation !== q.generation) return fail('generation', [f])
        if (s.at !== q.at || s.revision !== q.revision || s.originRevision !== (q.originRevision ?? 0))
          return fail('range', [f])
        revisions.set(f, entry)
        // A capability and its version suffice to pin a page. Materialize
        // serialized content identifiers only for a descriptor consumer.
        if (entry.tiles) pending.push(entries.length)
        entries.push([f, entry.tiles ? undefined : entry.descriptor])
      } else entries.push([f, snapshot(d.value)])
    } catch {
      return fail('schema', [f])
    }
    if (q.dependencies) {
      const dep = Object.getOwnPropertyDescriptor(q.dependencies, f)
      if (dep) {
        if (!('value' in dep) || !Array.isArray(dep.value)) return fail('schema', [f])
        try {
          for (const id of snapshot(dep.value)) {
            if (typeof id !== 'string' || !id) return fail('schema', [f])
            deps.add(id)
          }
        } catch {
          return fail('schema', [f])
        }
      }
    }
  }
  let open = true
  const out: Observation = {
    source: q.source,
    scope: q.scope,
    generation: q.generation,
    revision: q.revision,
    at: q.at,
    producerClock: q.producerClock ?? 'game',
    frameOfReference: q.frameOfReference ?? q.scope,
    originRevision: q.originRevision ?? 0,
    committedThrough: q.committedThrough,
    values: pending.length ? {} : Object.freeze(Object.fromEntries(entries)),
    validSpan: grant.span,
    permittedFields: fields,
    dependencies: Object.freeze([...deps].sort()),
    quality: latest === q.at ? 'exact' : 'hold',
    valid: () => open && grant.valid(),
    release: () => {
      open = false
      detach(out)
    },
  }
  if (pending.length) Object.defineProperty(out, 'values', { get: descriptors(out, entries, pending) })
  Object.freeze(out)
  receipts.add(out)
  attach(out, revisions)
  return ok(out)
}

// Capture only detached metadata and field names here. The page table is
// reachable through the revocable pin, never through the descriptor getter.
function descriptors(read: Observation, entries: [string, unknown][], pending: number[]) {
  let values: Observation['values'] | undefined
  return () => {
    if (!values) {
      for (const i of pending) {
        const pair = entries[i]
        pair[1] = resolveRevision(read, pair[0])?.descriptor
      }
      values = Object.freeze(Object.fromEntries(entries))
      entries.length = pending.length = 0
    }
    return values
  }
}

/** Recheck a read capability at the last submission boundary. */
export function valid(read: Observation): boolean {
  return receipts.has(read) && read.valid()
}

/** Interpolate a recorded scalar only between two authorized, adjacent and compatible samples. */
export function interpolate(
  a: Observation,
  b: Observation,
  field: string,
  t: number,
  continuous: boolean,
): Result<number> {
  if (!valid(a) || !valid(b) || !a.permittedFields.includes(field) || !b.permittedFields.includes(field))
    return fail('authority')
  if (a.source !== b.source || !['take', 'stage'].includes(a.source) || !continuous)
    return fail('missing')
  if (
    a.scope !== b.scope ||
    a.generation !== b.generation ||
    a.originRevision !== b.originRevision ||
    a.revision !== b.revision ||
    a.producerClock !== b.producerClock ||
    a.frameOfReference !== b.frameOfReference
  )
    return fail('generation')
  const x = a.values[field],
    y = b.values[field]
  if (
    typeof x !== 'number' ||
    typeof y !== 'number' ||
    b.at !== a.at + 1 ||
    !Number.isFinite(t) ||
    t < a.at ||
    t > b.at
  )
    return fail('range')
  const weight = t - a.at
  return ok((1 - weight) * x + weight * y)
}

export interface ForkPort<S, H> {
  open: (saved: S) => H
  advance: (handle: H, count: number) => void
  projection: (handle: H) => ObservationQuery
  close: (handle: H) => void
}
/** Run only a prediction port. Never attach a store, publisher or fallback live world. */
export function fork<S, H>(
  port: ForkPort<S, H>,
  saved: S,
  ticks: number,
  grant: Grant,
): Result<Observation> {
  if (!authorized(grant)) return fail('authority')
  if (!tick(ticks)) return fail('range')
  try {
    const h = port.open(saved)
    try {
      if (ticks) port.advance(h, ticks)
      const q = port.projection(h)
      if (q.source !== 'fork') return fail('authority')
      return pin(q, grant)
    } finally {
      port.close(h)
    }
  } catch (error) {
    const reason = error as {
      code?: string
      data?: { code?: string; context?: Record<string, unknown> }
    }
    const code = reason?.data?.code ?? reason?.code
    return fail(code === 'world.unsupported' ? code : 'checkpoint', [], {
      cause: code ?? 'world.fork',
      system: reason?.data?.context?.system,
    })
  }
}

export interface SpatialQuery {
  xM: number
  speed: number
  leadSeconds: number
  cutM?: number
  space: string
  cellM?: number
  areaM?: number
  allowed?: (area: number) => boolean
}
/** Calculate signed origin-relative positions and swept areas without activating or saving a zone. */
export function demand(
  q: SpatialQuery,
): Result<{ cell: number; localM: number; leadM: number; areas: number[] }> {
  if (q.space !== 'm') return fail('space')
  const cellM = q.cellM ?? 1024,
    areaM = q.areaM ?? 64
  const leadM = q.speed * q.leadSeconds
  const cell = Math.floor(q.xM / cellM),
    start = Math.floor(q.xM / areaM),
    end = Math.floor((q.xM + leadM) / areaM)
  if (
    ![q.xM, q.speed, q.leadSeconds, cellM, areaM, leadM, q.cutM ?? 0].every(Number.isFinite) ||
    cellM <= 0 ||
    areaM <= 0 ||
    q.leadSeconds < 0 ||
    ![cell, start, end].every(Number.isSafeInteger)
  )
    return fail('range')
  if (Math.abs(end - start) > 65535) return fail('budget')
  const areas = new Set<number>()
  for (let i = 0; i <= Math.abs(end - start); i++) areas.add(start + Math.sign(end - start) * i)
  if (q.cutM !== undefined) areas.add(Math.floor(q.cutM / areaM))
  for (const area of areas) {
    if (!Number.isSafeInteger(area)) return fail('range')
    if (q.allowed && !q.allowed(area)) return fail('authority')
  }
  return ok({ cell, localM: q.xM - cell * cellM, leadM, areas: [...areas] })
}

const defaults = {
  play: 'safeView',
  watch: 'safeView',
  preview: 'markedProxy',
  master: 'failFrame',
  set: 'failFrame',
} as const
type Use = keyof typeof defaults
type Late = (typeof defaults)[Use]

/** Check a presentation profile before linking it. Any use may require exact frames. */
export function allowsLate(use: string, late: Late): boolean {
  return Object.hasOwn(defaults, use) && (late === 'failFrame' || late === defaults[use as Use])
}

/** Resolve the declared late policy. Exact requests wait for at most five seconds. */
export function readiness(
  use: Use,
  ready: boolean,
  elapsedMs: number,
  late: Late = defaults[use],
): Result<'exact' | 'safeView' | 'markedProxy' | 'waiting'> {
  if (!allowsLate(use, late)) return fail('authority')
  if (!Number.isFinite(elapsedMs) || elapsedMs < 0) return fail('range')
  if (ready) return ok('exact')
  if (late !== 'failFrame') return ok(late)
  return elapsedMs >= 5000 ? fail('missing') : ok('waiting')
}
