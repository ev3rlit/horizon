import { observation } from '../engine'
import { fail } from '../ir/fault'
import { same } from '../ir/data'
import * as archive from './archive'
import type { Program } from './contract'
import { version, type Budget, type Consumer, type PageCost, type Decision } from './planner'
import { open, query, type Publication } from './session'
import type { Residency, ResidencyLease } from './residency'

/** Bind the already-published device lease to the route, not just to the planning estimate.
 * The renderer owns draw submission and device completion. This adapter never infers either. */
export function published(
  owner: Residency,
  read: observation.Observation,
  leases: ReadonlyMap<string, ResidencyLease>,
): Publication {
  const snapshot = new Map(leases)
  return {
    valid(candidate, page, fields) {
      const lease = snapshot.get(page.id)
      if (
        candidate !== read ||
        !lease ||
        lease.id !== page.id ||
        lease.bytes > page.bytes ||
        lease.scope !== read.scope ||
        lease.sourceGeneration !== read.generation ||
        lease.at !== read.at ||
        lease.read !== read ||
        !fields.includes(lease.output) ||
        lease.output !== (page.output ?? page.id) ||
        !read.permittedFields.includes(lease.output)
      )
        return false
      try {
        return owner.slots(lease).length > 0
      } catch {
        return false
      }
    },
  }
}

type Sizes = Readonly<{ deviceBytes: number; decodedBytes: number }>
type Options = NonNullable<Parameters<typeof archive.open>[2]>
type Read = observation.Observation
const unavailable = (key: string): never =>
  fail('notReady', [key], 'Missing or expired projection.', {}, 'runtime')

/** Load only the fields selected by the joint planner. Sizes describe the actual decoded and
 * render-packed outputs, separately from the encoded manifest. This is host availability:
 * any real display uploads are still reserved in the device host before writing.
 */
export function stream(
  program: Program,
  initial: Read,
  fields: Readonly<Record<string, Sizes>>,
  fetch: archive.Reader,
  limits?: Options,
) {
  const store = archive.open(initial, fetch, limits)
  const sizes = new Map(Object.entries(structuredClone(fields)))
  let read = initial,
    closed = false,
    last = -1,
    latest: Decision | undefined
  const loaded = new Map<string, archive.Loaded>(),
    staged = new Map<string, archive.Loaded>()
  const inflight = new Map<string, Promise<void>>()
  const check = () => {
    if (closed || !observation.valid(read)) unavailable('read')
  }
  const page = (field: string): PageCost => {
    const entry = archive.schema.parse(read.values[field])
    const size = sizes.get(field) ?? unavailable(field)
    const bytes = size.deviceBytes,
      hostBytes = size.decodedBytes + entry.bytes
    if (!Number.isSafeInteger(size.decodedBytes) || size.decodedBytes < 1) unavailable(field)
    return {
      id: field,
      bytes,
      hostBytes,
      readBytes: entry.bytes,
      ready: loaded.get(field)?.valid() === true,
    }
  }
  const bindings = new WeakMap<PageCost, WeakRef<archive.Loaded>>()
  const publication: Publication = {
    valid(candidate, p) {
      const item = loaded.get(p.id)
      if (candidate !== read || closed || !item?.valid() || !same(p, page(p.id))) return false
      if (!bindings.has(p)) bindings.set(p, new WeakRef(item))
      return bindings.get(p)?.deref() === item
    },
    resolve(candidate, field) {
      if (candidate !== read || !read.permittedFields.includes(field)) unavailable(field)
      if (!sizes.has(field)) return candidate.values[field]
      const item = loaded.get(field)
      // Typed arrays are mutable even behind a readonly type. Never lend the cache itself.
      return item?.valid() ? structuredClone(item.value) : unavailable(field)
    },
  }
  const session = open(program, publication)
  session.publish(read)
  const offers = new Map(program.offers.map((o) => [o.id, o.fields]))
  function boundary(seq: number, requests: readonly Consumer[]) {
    check()
    if (!Number.isSafeInteger(seq) || seq <= last) unavailable('sequence')
    last = seq
    for (const [key, item] of staged) if (item.valid()) loaded.set(key, item)
    staged.clear()
    return requests.map((c) => ({
      ...c,
      routes: c.routes.map((route) => {
        if (route.pages?.length || route.version)
          fail('representation', [route.offer], 'Stream owns page identities and publication versions.')
        const keys = offers.get(route.offer) ?? unavailable(route.offer)
        if (!keys.every((k) => read.permittedFields.includes(k))) return route
        return { ...route, version: version(read), pages: keys.filter((k) => sizes.has(k)).map(page) }
      }),
    }))
  }
  function keep(decision: Decision) {
    latest = decision
    const retained = new Set(
      [...(decision.current?.pages ?? []), ...(decision.desired?.pages ?? [])].map((p) => p.id),
    )
    for (const key of loaded.keys()) if (!retained.has(key)) loaded.delete(key)
  }
  /** An accepted manifest read still needs a later boundary. No I/O in a pure plan/query. */
  async function load(decision: Decision) {
    check()
    if (decision !== latest) unavailable('decision')
    const original = read
    for (const { page: p } of decision.needs) {
      if (read !== original || latest !== decision) unavailable(p.id)
      if (staged.has(p.id)) continue
      let work = inflight.get(p.id)
      if (!work) {
        const task = store
          .load(p.id)
          .then((item) => {
            if (!item.valid() || read !== original || inflight.get(p.id) !== task) unavailable(p.id)
            archive.verify(item, program.sources[p.id])
            staged.set(p.id, item)
          })
          .finally(() => {
            if (inflight.get(p.id) === task) inflight.delete(p.id)
          })
        work = task
        inflight.set(p.id, task)
      }
      await work
    }
  }
  return Object.freeze({
    load,
    query(seq: number, requests: readonly Consumer[], budget: Budget) {
      const result = query(program, read, boundary(seq, requests), { ...budget, now: seq }, publication)
      keep(result.decision)
      return result
    },
    prepare(
      requests: readonly Consumer[],
      budget: Budget,
      options: Parameters<typeof session.prepare>[2],
    ) {
      const result = session.prepare(
        boundary(options.seq, requests),
        { ...budget, now: options.seq },
        options,
      )
      keep(result.decision)
      return result
    },
    replace(next: Read) {
      if (next.at < read.at) unavailable('revision')
      store.replace(next)
      session.publish(next)
      read = next
      latest = undefined
      inflight.clear()
      loaded.clear()
      staged.clear()
    },
    evict(field: string) {
      store.evict(field)
      loaded.delete(field)
      staged.delete(field)
      inflight.delete(field)
    },
    previous: session.previous,
    measure: session.measure,
    stats: () => ({ ...store.stats(), loaded: loaded.size, staged: staged.size }),
    close() {
      closed = true
      latest = undefined
      store.close()
      session.close()
      inflight.clear()
      loaded.clear()
      staged.clear()
    },
  })
}
