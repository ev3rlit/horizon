import { farPageDigest } from '../../representation/residency-digest'
import { checkResidencyGrant, type ResidencyLease } from '../../representation/residency'
import { observation } from '../../engine'
import { asFault, fail } from '../../ir/fault'
import { freeze, same } from '../../ir/data'
import type { CacheStats, Demand, FarLimits, Page, PagePipeline, Provider } from './types'

export const farLimits: FarLimits = Object.freeze({
  totalBytes: 4096 * 2 ** 20,
  cacheBytes: 1536 * 2 ** 20,
  workBytes: 1024 * 2 ** 20,
  hostBytes: 1536 * 2 ** 20,
  encodedBytes: 512 * 2 ** 20,
  flightBytes: 128 * 2 ** 20,
  uploadBytes: 16 * 2 ** 20,
  reads: 8,
})
export { farPageDigest }
export const integer = (n: number) => Number.isSafeInteger(n) && n >= 0
export function budget(key: keyof FarLimits, value: number, max: number) {
  if (!integer(value) || value > max)
    fail(
      'executionBudget',
      ['far', key],
      'Reservation exceeds the declared limit.',
      { value: String(value), max },
      'runtime',
    )
}
const fault = (p: Page) =>
  fail(
    'farPage',
    ['far', p.source.key, p.address],
    'Page metadata, contents or encoding differ from the requested version.',
    {},
    'runtime',
  )
const keyOf = (p: Page) =>
  JSON.stringify([p.source.key, p.source.revision, p.source.manifest, p.part, p.address, p.bake])
const ordered = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)
type Entry = {
  key: string
  page: Page
  controller: AbortController
  rank: number
  request: number
  pins: number
  used: number
  offset: number
  bytes?: Uint8Array
  physical?: ResidencyLease
}
const ready = (e: Entry) => e.offset === e.page.decodedBytes

/** Reads reserve their peak before starting. Only begin() publishes new content, so a
 * completed task cannot change a selection while the display graph consumes it. */
export function pageStore(limits: FarLimits, pipeline: PagePipeline) {
  for (const key of Object.keys(farLimits) as (keyof FarLimits)[]) {
    if (!integer(limits[key]) || !limits[key])
      fail('executionBudget', ['far', key], 'Expected a positive budget.')
  }
  const physical = pipeline.residency
  if (physical) {
    const { owner } = physical
    budget('uploadBytes', owner.stats().uploadBytes, limits.uploadBytes)
    budget('cacheBytes', owner.stats().limit, limits.cacheBytes)
    budget('totalBytes', owner.stats().limit, limits.totalBytes)
    if (pipeline.stage || pipeline.release)
      fail('farPage', ['residency'], 'Bind a single physical staging owner.')
  }
  const validate = (output?: Page['part']) => {
    if (!physical) return
    if (
      !observation.authorized(physical.grant) ||
      (output !== undefined && !physical.grant.fields.includes(output)) ||
      physical.at < physical.grant.span[0] ||
      physical.at >= physical.grant.span[1] ||
      !integer(physical.at)
    )
      fail('farOwnership', ['residency'], 'The source grant is not live at this tick.', {}, 'runtime')
  }
  const access = (p: Page) => {
    if (!physical) return
    const { grant, at } = physical
    const domain = { scope: grant.scope, generation: grant.generation, at, output: p.part }
    checkResidencyGrant(domain, grant)
    return domain
  }
  const entries = new Map<string, Entry>()
  const jobs = new Set<Promise<void>>()
  const sources = new Map<string, Provider>()
  let roots = new Set<string>(),
    published = true
  // An outgoing complete publication remains pinned while its successor is
  // being verified. These pins do not authorize using the old content as new.
  const outgoing = new Set<Entry>()
  const rootsReady = () =>
    [...roots].every((k) => {
      const e = entries.get(k)
      return e && ready(e)
    })
  const capacity = physical?.owner.stats().limit ?? limits.cacheBytes
  const allocation = (p: Page) => physical?.owner.reservationSize(p.decodedBytes) ?? p.decodedBytes
  const footprint = (p: Page) =>
    physical
      ? JSON.stringify([p.source.key, p.address, p.bake, p.part, p.digest, p.decodedBytes])
      : keyOf(p)
  // Local admission includes pending reads whose immutable content has not
  // reached the device pool yet. The pool itself enforces cross-reader limits.
  const demand = new Map<string, number>()
  let planned = 0
  const account = (p: Page, delta: number) => {
    const key = footprint(p)
    const count = demand.get(key) ?? 0
    if (!count) planned += allocation(p)
    if (count + delta === 0) {
      planned -= allocation(p)
      demand.delete(key)
    } else demand.set(key, count + delta)
  }
  let request = 0,
    readCount = 0,
    flightBytes = 0,
    encodedBytes = 0,
    activeReads = 0,
    cacheBytes = 0,
    transferred = 0,
    evicted = 0,
    stale = 0,
    failed = 0,
    peakBytes = 0,
    hostBytes = 0,
    workBytes = 0
  let closed = false,
    lastError: CacheStats['lastError']
  const check = (p: Page, provider = sources.get(p.source.key)) => {
    if (
      !provider ||
      !same(p.source, provider.source) ||
      !p.address ||
      !p.bake ||
      !integer(p.bytes) ||
      !integer(p.decodedBytes) ||
      !p.bytes ||
      !p.decodedBytes ||
      !/^[0-9a-f]{64}$/.test(p.digest) ||
      ![
        'directory',
        'placements',
        'mesh',
        'proxy',
        'brick',
        'views',
        'height',
        'coverage',
        'moments',
        'samples',
      ].includes(p.part)
    )
      fault(p)
    const e = entries.get(keyOf(p))
    if (e && !same(e.page, p)) fault(p)
  }
  const drop = (e: Entry) => {
    if (e.pins || entries.get(e.key) !== e) return
    entries.delete(e.key)
    if (!e.bytes) {
      flightBytes -= e.page.bytes + e.page.decodedBytes
      encodedBytes -= e.page.bytes
      activeReads--
      e.controller.abort()
    }
    cacheBytes -= e.page.decodedBytes
    account(e.page, -1)
    evicted++
    if (e.physical) physical!.owner.release(e.physical)
    if (e.offset && !physical) {
      // A faulty external release must not leave later pins or reservations stranded.
      try {
        pipeline.release?.(e.page)
      } catch (error) {
        lastError = asFault(error, 'farPage').data
        failed++
      }
    }
  }
  const releaseOutgoing = () => {
    for (const e of outgoing) {
      e.pins--
      drop(e)
    }
    outgoing.clear()
  }
  const add = (provider: Provider, replace = false) => {
    const { source, roots: list } = provider
    const prior = sources.get(source.key)
    if (
      !source.key ||
      !source.manifest ||
      !integer(source.revision) ||
      !!prior !== replace ||
      (prior && source.revision <= prior.source.revision)
    )
      fail('farOwnership', ['sources', source.key], 'A source must have a unique increasing version.')
    for (const p of list) check(p, provider)
    if (new Set(list.map(keyOf)).size !== list.length) fail('farPage', ['roots'], 'A root was repeated.')
    const changed = freeze({
      source: structuredClone(source),
      roots: structuredClone(list),
      read: provider.read.bind(provider),
    })
    const all = [...Array.from(sources.values()).filter((s) => s.source.key !== source.key), changed]
    const pages = all.flatMap((s) => s.roots)
    const held = new Set(outgoing)
    if (physical && prior && rootsReady()) {
      for (const p of prior.roots) held.add(entries.get(keyOf(p))!)
    }
    const together = [...pages, ...Array.from(held, (e) => e.page)]
    const bytes = together.reduce((n, p) => n + p.decodedBytes, 0)
    // Equal source bytes, recipe and logical address can share a physical
    // slot across revisions. Host reads still coexist during verification.
    const distinct = new Map(together.map((p) => [footprint(p), p]))
    const required = [...distinct.values()].reduce((n, p) => n + allocation(p), 0)
    budget('cacheBytes', required, capacity)
    budget('totalBytes', required, limits.totalBytes)
    // The final outstanding root must coexist with its encoded input. Check
    // the worst completion order before retiring the previous publication.
    const largest = pages.reduce((n, p) => Math.max(n, p.bytes), 0)
    budget('hostBytes', bytes + largest, limits.hostBytes)
    for (const p of pages) {
      budget('flightBytes', p.bytes + p.decodedBytes, limits.flightBytes)
      budget('encodedBytes', p.bytes, limits.encodedBytes)
    }
    for (const e of held)
      if (!outgoing.has(e)) {
        e.pins++
        outgoing.add(e)
      }
    sources.set(source.key, changed)
    roots = new Set(pages.map(keyOf))
    for (const e of entries.values()) if (e.page.source.key === source.key) drop(e)
    published = rootsReady()
    if (outgoing.size && published) releaseOutgoing()
  }
  const start = (p: Page, rank: number) => {
    const key = keyOf(p),
      provider = sources.get(p.source.key)!
    const e: Entry = {
      key,
      page: freeze(structuredClone(p)),
      controller: new AbortController(),
      rank,
      request: ++request,
      pins: 0,
      used: -1,
      offset: 0,
    }
    entries.set(key, e)
    cacheBytes += p.decodedBytes
    account(p, 1)
    peakBytes = Math.max(peakBytes, cacheBytes)
    activeReads++
    readCount++
    encodedBytes += p.bytes
    flightBytes += p.bytes + p.decodedBytes
    const current = () => entries.get(key) === e
    const task = Promise.resolve()
      .then(async () => {
        if (!current()) return
        const domain = access(p)
        let encoded = await provider.read(e.page, e.controller.signal)
        if (!current()) {
          stale++
          return
        }
        if (
          !(encoded instanceof Uint8Array) ||
          encoded.byteLength !== p.bytes ||
          encoded.buffer.byteLength !== p.bytes
        )
          fault(p)
        // Freeze the checked byte image across asynchronous digest and decode.
        if (physical) encoded = new Uint8Array(encoded)
        const digest = await farPageDigest(encoded)
        if (!current()) {
          stale++
          return
        }
        if (digest !== p.digest) fault(p)
        const decoded = pipeline.decode?.(e.page, encoded) ?? encoded
        if (
          !(decoded instanceof Uint8Array) ||
          decoded.byteLength !== p.decodedBytes ||
          decoded.buffer.byteLength !== p.decodedBytes
        )
          fault(p)
        if (domain && physical) {
          const lease = await physical.owner.reserve(
            {
              ...domain,
              id: JSON.stringify([p.source.key, p.address]),
              quality: p.bake,
              data: decoded,
            },
            physical.grant,
          )
          if (!current()) {
            physical.owner.release(lease)
            stale++
            return
          }
          e.physical = lease
        }
        e.bytes = decoded
        activeReads--
        encodedBytes -= p.bytes
        flightBytes -= p.bytes + p.decodedBytes
      })
      .catch((error) => {
        if (!current()) {
          stale++
          return
        }
        lastError = asFault(error, 'farPage').data
        failed++
        drop(e)
      })
    jobs.add(task)
    void task.finally(() => jobs.delete(task))
  }
  const begin = (sequence?: number) => {
    validate()
    if (physical) physical.owner.begin(sequence ?? physical.owner.stats().sequence + 1)
    let left = limits.uploadBytes
    for (const e of [...entries.values()]
      .filter((e) => e.bytes && !ready(e))
      .sort((a, b) => a.rank - b.rank || a.request - b.request)) {
      if (physical) {
        const lease = e.physical!
        try {
          if (physical.owner.publish([lease])) e.offset = e.page.decodedBytes
          else transferred += physical.owner.advance(lease)
        } catch (error) {
          drop(e)
          throw asFault(error, 'farPage')
        }
        continue
      }
      const size = Math.min(left, e.page.decodedBytes - e.offset)
      if (!size) break
      try {
        pipeline.stage?.(e.page, e.offset, e.bytes!.subarray(e.offset, e.offset + size))
      } catch (error) {
        drop(e)
        throw asFault(error, 'farPage')
      }
      e.offset += size
      left -= size
      transferred += size
    }
    published = rootsReady()
    if (outgoing.size && published) releaseOutgoing()
  }
  const get = (p: Page) => {
    access(p)
    check(p)
    const e = entries.get(keyOf(p))
    return e && ready(e) && !(physical && roots.has(e.key) && !published) ? e : undefined
  }
  const deviceCache = () => physical?.owner.stats().used ?? cacheBytes
  const reserve = (host: number, work: number) => {
    budget('hostBytes', hostBytes + cacheBytes + encodedBytes + host, limits.hostBytes)
    budget('workBytes', workBytes + work, limits.workBytes)
    budget('totalBytes', workBytes + deviceCache() + work, limits.totalBytes)
    hostBytes += host
    workBytes += work
    return () => {
      hostBytes -= host
      workBytes -= work
    }
  }
  const schedule = (needs: readonly Demand[]) => {
    const wanted = new Map<string, Demand>()
    const rootNeeds = Array.from(sources.values()).flatMap((s) =>
      s.roots.map((page) => ({ page, users: [], rank: -1 })),
    )
    for (const d of [...rootNeeds, ...needs]) {
      check(d.page)
      const key = keyOf(d.page),
        prior = wanted.get(key)
      if (prior && !same(prior.page, d.page)) fault(d.page)
      if (!prior || d.rank < prior.rank) wanted.set(key, d)
    }
    const list = [...wanted].sort(([k, a], [j, b]) => a.rank - b.rank || ordered(k, j))
    // A request large enough to exceed a limit on an empty pool cannot make progress.
    for (const [, { page: p }] of list) {
      budget('encodedBytes', p.bytes, limits.encodedBytes)
      budget('flightBytes', p.bytes + p.decodedBytes, limits.flightBytes)
      budget('cacheBytes', allocation(p), capacity)
      budget('totalBytes', allocation(p), limits.totalBytes)
      budget('hostBytes', p.bytes + p.decodedBytes, limits.hostBytes)
    }
    for (const e of entries.values()) if (!ready(e) && !wanted.has(e.key)) drop(e)
    for (const [key, { page: p, rank }] of list) {
      if (entries.has(key)) continue
      if (activeReads >= limits.reads) break
      if (
        flightBytes + p.bytes + p.decodedBytes > limits.flightBytes ||
        encodedBytes + p.bytes > limits.encodedBytes
      )
        continue
      const extra = demand.has(footprint(p)) ? 0 : allocation(p)
      const full = () =>
        planned + extra > capacity ||
        workBytes + planned + extra > limits.totalBytes ||
        hostBytes + cacheBytes + encodedBytes + p.bytes + p.decodedBytes > limits.hostBytes
      if (full()) {
        const cold = [...entries.values()]
          .filter((e) => !e.pins && !roots.has(e.key) && !wanted.has(e.key))
          .sort((a, b) => a.used - b.used || ordered(a.key, b.key))
        for (const e of cold) {
          drop(e)
          if (!full()) break
        }
      }
      if (!full()) start(p, rank)
    }
    return published
  }
  return {
    add,
    validate,
    sources,
    begin,
    schedule,
    reserve,
    lookup: (p: Page) => get(p)?.bytes,
    pin(pages: readonly Page[]) {
      const pinned = new Set<Entry>()
      for (const p of pages) {
        const e = get(p)
        if (!e)
          fail('farCoverage', ['pages', p.address], 'Selected page is not yet available.', {}, 'runtime')
        pinned.add(e)
      }
      const fence =
        physical && pinned.size ? physical.owner.submit([...pinned].map((e) => e.physical!)) : undefined
      for (const e of pinned) e.pins++
      return {
        adopt(seq: number) {
          for (const e of pinned) e.used = seq
        },
        release() {
          for (const e of pinned) {
            e.pins--
            if (closed || !same(sources.get(e.page.source.key)?.source, e.page.source)) drop(e)
          }
          if (fence) physical!.owner.complete(fence)
          pinned.clear()
        },
      }
    },
    stats(): CacheStats {
      const ledger = physical?.owner.stats()
      return {
        ...(ledger && {
          transfer: {
            sequence: ledger.sequence,
            sent: ledger.sent,
            direct: ledger.direct,
            uploadBytes: ledger.uploadBytes,
          },
        }),
        cacheBytes: ledger?.used ?? cacheBytes,
        peakBytes: ledger?.peak ?? peakBytes,
        hostBytes: hostBytes + cacheBytes + encodedBytes,
        encodedBytes,
        flightBytes,
        activeReads,
        readCount,
        resident: [...entries.values()].filter(ready).length,
        pinned: [...entries.values()].filter((e) => e.pins).length,
        evicted,
        stale,
        failed,
        transferred,
        ...(lastError && { lastError }),
      }
    },
    remaining() {
      return {
        cacheBytes: limits.cacheBytes - deviceCache(),
        totalBytes: limits.totalBytes - deviceCache() - workBytes,
        workBytes: limits.workBytes - workBytes,
      }
    },
    async flush() {
      await Promise.all([...jobs])
      await physical?.owner.flush()
    },
    close() {
      closed = true
      releaseOutgoing()
      for (const e of entries.values()) drop(e)
    },
  }
}
