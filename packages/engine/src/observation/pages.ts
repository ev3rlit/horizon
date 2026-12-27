import { fail, ok, type Result } from '../cinematic/result.js'
import { authorized, type Grant } from './grant.js'

export type Page = Readonly<{
  grantClass: string
  artifactDigest: string
  output: string
  page: string
  quality: string
  bytes: number
  staging?: number
  metadata?: number
}>
export type PageRequest = Readonly<{
  page: Page
  reader: string
  priority: 'game' | 'coverage' | 'optional'
  deadline: number
  errorPx: number
}>
export type Lease = Readonly<{
  key: string
  device: string
  generation: number
  slot: number
  request: number
}>
export type Transfer = Readonly<{ device: string; generation: number; slot: number; serial: number }>
export type Fence = Readonly<{ device: string; generation: number; serial: number }>
export type Coverage = Readonly<{
  parent: readonly number[]
  children: readonly (readonly number[])[]
  mips?: boolean
  material?: boolean
}>
type Entry = {
  page: Page
  size: number
  slot: number
  state: 'reserved' | 'reading' | 'prepared' | 'resident' | 'retiring'
  readers: Map<Lease, Grant>
  pending: Set<Fence>
  upload?: Transfer
}
function key(p: Page): string {
  return JSON.stringify([p.grantClass, p.artifactDigest, p.output, p.page, p.quality])
}
const rank = { game: 0, coverage: 1, optional: 2 }
function order(a: PageRequest, b: PageRequest) {
  return (
    rank[a.priority] - rank[b.priority] ||
    a.deadline - b.deadline ||
    b.errorPx - a.errorPx ||
    (a.reader < b.reader ? -1 : a.reader > b.reader ? 1 : 0)
  )
}

/** Keep all requesting readers but queue each compatible source only once. */
export function queuePages(requests: readonly PageRequest[]): PageRequest[][] {
  const groups = new Map<string, PageRequest[]>()
  for (const req of [...requests].sort(order)) {
    const k = key(req.page)
    if (!groups.has(k)) groups.set(k, [])
    groups.get(k)!.push(req)
  }
  return [...groups.values()]
}

/** Prove an exact partition of source face IDs and all required mip boundaries. */
export function coverage(
  parent: readonly number[],
  children: readonly (readonly number[])[],
  mips = true,
): Result<void> {
  const remaining = new Set(parent)
  if (
    !parent.length ||
    remaining.size !== parent.length ||
    parent.some((id) => !Number.isSafeInteger(id) || id < 0)
  )
    return fail('coverage')
  for (const child of children) {
    if (!child.length) return fail('coverage')
    for (const id of child) if (!remaining.delete(id)) return fail('coverage')
  }
  if (remaining.size) return fail('coverage')
  return mips ? ok(undefined) : fail('mip')
}

const bytes = (n: number) => Number.isSafeInteger(n) && n >= 0
/** Create one device allocation owner. Consumers hold immutable leases and report actual GPU completion. */
export function pagePool(device: string, limit: number, reclaim?: (slot: number) => void) {
  const pages = new Map<string, Entry>()
  let used = 0,
    peak = 0,
    generation = 1,
    serial = 0
  const available = (e: Entry) => [...e.readers.values()].some((g) => g.valid())
  function entry(l: Lease): Entry | undefined {
    const e = pages.get(l.key)
    return e && e.readers.get(l)?.valid() ? e : undefined
  }
  function collect(k: string, e: Entry) {
    for (const [l, g] of e.readers) if (!g.valid()) e.readers.delete(l)
    if (e.readers.size) return
    e.state = 'retiring'
    if (!e.pending.size && e.upload === undefined) {
      used -= e.size
      pages.delete(k)
      reclaim?.(e.slot)
    }
  }
  function sweep() {
    for (const [k, e] of pages) collect(k, e)
  }
  /** Reserve all physical bytes before issuing a load, including staging and retired pages. */
  function reserve(page: Page, grant: Grant): Result<Lease> {
    sweep()
    if (!authorized(grant) || page.grantClass !== grant.id) return fail('authority')
    const sizes = [Math.ceil(page.bytes / 4) * 4, page.staging ?? 0, page.metadata ?? 0]
    const size = sizes.reduce((a, b) => a + b, 0)
    if (
      !device ||
      !page.artifactDigest ||
      !page.page ||
      !page.output ||
      !page.quality ||
      !bytes(page.bytes) ||
      !bytes(limit) ||
      !page.bytes ||
      !sizes.every(bytes) ||
      !bytes(size)
    )
      return fail('range')
    const k = key(page)
    let e = pages.get(k)
    if (e) {
      if (e.state === 'retiring') return fail('stale')
      if (e.page.bytes !== page.bytes || e.size !== size) return fail('conflict')
    } else {
      if (size > limit - used) return fail('budget', [], { used, limit, short: size - (limit - used) })
      e = {
        page: Object.freeze({ ...page }),
        size,
        slot: ++serial,
        state: 'reserved',
        readers: new Map(),
        pending: new Set(),
      }
      pages.set(k, e)
      used += size
      peak = Math.max(peak, used)
    }
    const l = Object.freeze({ key: k, device, generation, slot: e.slot, request: ++serial })
    e.readers.set(l, grant)
    return ok(l)
  }
  /** Start a single aligned upload. Retain its ticket even if its initiating reader cancels. */
  function begin(l: Lease, remainingBytes: number): Result<{ ticket: Transfer; bytes: number }> {
    const e = entry(l)
    if (!e || e.state !== 'reserved') return fail('stale')
    const n = Math.ceil(e.page.bytes / 4) * 4
    if (!bytes(remainingBytes) || remainingBytes < n) return fail('budget', [], { sent: 0 })
    e.state = 'reading'
    e.upload = Object.freeze({ device, generation, slot: e.slot, serial: ++serial })
    return ok({ ticket: e.upload, bytes: n })
  }
  /** Resolve an upload on its original device, disregarding stale or unreferenced completions. */
  function ready(ticket: Transfer, digest: string): Result<void> {
    for (const [k, e] of pages) {
      if (!ticket || e.upload !== ticket) continue
      delete e.upload
      collect(k, e)
      if (e.state === 'retiring') return fail('stale')
      if (e.page.artifactDigest !== digest) {
        e.state = 'reserved'
        return fail('stale')
      }
      e.state = 'prepared'
      return ok(undefined)
    }
    return fail('stale')
  }
  /** Publish the complete replacement group together. Existing immutable group snapshots stay unchanged. */
  function publish(leases: readonly Lease[], proof?: Coverage): Result<void> {
    if (!leases.length) return fail('missing')
    const group: Entry[] = []
    for (const l of leases) {
      const e = entry(l)
      if (!e) return fail('stale')
      if (e.state !== 'prepared' && e.state !== 'resident') return fail('notReady')
      if (!group.includes(e)) group.push(e)
    }
    if (proof) {
      if (proof.children.length !== group.length) return fail('coverage')
      const valid = coverage(proof.parent, proof.children, proof.mips)
      if (!valid.ok) return valid
      if (proof.material === false) return fail('missing')
    }
    for (const e of group) e.state = 'resident'
    return ok(undefined)
  }
  /** Snapshot only the resident pages in this grant class for a new presentation group. */
  function resident(grant: Grant) {
    sweep()
    return Object.freeze(
      [...pages.values()]
        .filter(
          (e) =>
            grant.valid() &&
            e.page.grantClass === grant.id &&
            e.state === 'resident' &&
            available(e) &&
            [...e.readers.values()].includes(grant),
        )
        .map((e) => e.page),
    )
  }
  /** Record all resources referenced by a device submission and return its unique fence. */
  function submit(leases: readonly Lease[]): Result<Fence> {
    const entries = leases.map(entry)
    if (!entries.length || entries.some((e) => e?.state !== 'resident')) return fail('stale')
    const fence = Object.freeze({ device, generation, serial: ++serial })
    for (const e of entries) e!.pending.add(fence)
    return ok(fence)
  }
  /** Signal a known completion. A missing fence leaves pages quarantined. */
  function complete(fence: Fence) {
    for (const [k, e] of pages) if (e.pending.delete(fence)) collect(k, e)
  }
  /** Release this reader only. Pending transfers and outstanding GPU work retain their own pins. */
  function release(l: Lease) {
    const e = pages.get(l.key)
    if (e?.readers.delete(l)) collect(l.key, e)
  }
  /** Invalidate all old handles after confirmed device loss. */
  function lose() {
    const lost = [...pages.values()]
    generation++
    pages.clear()
    used = 0
    for (const e of lost) reclaim?.(e.slot)
  }
  /** Report allocated bytes including pending retirement; not a measurement of physical device memory. */
  function stats() {
    sweep()
    return {
      device,
      generation,
      used,
      peak,
      limit,
      count: pages.size,
      retiring: [...pages.values()].filter((e) => e.state === 'retiring').length,
    }
  }
  return Object.freeze({
    reserve,
    begin,
    ready,
    publish,
    resident,
    submit,
    complete,
    release,
    lose,
    stats,
  })
}
export type PagePool = ReturnType<typeof pagePool>
/** Acquire a per-reader allocation lease from its physical device owner. */
export const reserve = (pool: PagePool, page: Page, grant: Grant) => pool.reserve(page, grant)
/** Validate and atomically publish a replacement group. */
export const publish = (pool: PagePool, leases: readonly Lease[], proof?: Coverage) =>
  pool.publish(leases, proof)
/** Return a reader lease to its issuing pool. */
export const release = (pool: PagePool, l: Lease) => pool.release(l)
