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
export async function farPageDigest(bytes: Uint8Array) {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>)
  return Array.from(new Uint8Array(digest), (n) => n.toString(16).padStart(2, '0')).join('')
}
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
}
const ready = (e: Entry) => e.offset === e.page.decodedBytes

/** Reads reserve their peak before starting. Only begin() publishes new content, so a
 * completed task cannot change a selection while the display graph consumes it. */
export function pageStore(limits: FarLimits, pipeline: PagePipeline) {
  for (const key of Object.keys(farLimits) as (keyof FarLimits)[]) {
    if (!integer(limits[key]) || !limits[key])
      fail('executionBudget', ['far', key], 'Expected a positive budget.')
  }
  const entries = new Map<string, Entry>()
  const jobs = new Set<Promise<void>>()
  const sources = new Map<string, Provider>()
  let roots = new Set<string>()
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
    evicted++
    if (e.offset) {
      // A faulty external release must not leave later pins or reservations stranded.
      try {
        pipeline.release?.(e.page)
      } catch (error) {
        lastError = asFault(error, 'farPage').data
        failed++
      }
    }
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
    const bytes = pages.reduce((n, p) => n + p.decodedBytes, 0)
    budget('cacheBytes', bytes, limits.cacheBytes)
    budget('totalBytes', bytes, limits.totalBytes)
    // The final outstanding root must coexist with its encoded input. Check
    // the worst completion order before retiring the previous publication.
    const largest = pages.reduce((n, p) => Math.max(n, p.bytes), 0)
    budget('hostBytes', bytes + largest, limits.hostBytes)
    for (const p of pages) {
      budget('flightBytes', p.bytes + p.decodedBytes, limits.flightBytes)
      budget('encodedBytes', p.bytes, limits.encodedBytes)
    }
    sources.set(source.key, changed)
    roots = new Set(pages.map(keyOf))
    for (const e of entries.values()) if (e.page.source.key === source.key) drop(e)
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
    peakBytes = Math.max(peakBytes, cacheBytes)
    activeReads++
    readCount++
    encodedBytes += p.bytes
    flightBytes += p.bytes + p.decodedBytes
    const current = () => entries.get(key) === e
    const task = Promise.resolve()
      .then(async () => {
        if (!current()) return
        const encoded = await provider.read(e.page, e.controller.signal)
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
  const begin = () => {
    let left = limits.uploadBytes
    for (const e of [...entries.values()]
      .filter((e) => e.bytes && !ready(e))
      .sort((a, b) => a.rank - b.rank || a.request - b.request)) {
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
  }
  const get = (p: Page) => {
    check(p)
    const e = entries.get(keyOf(p))
    return e && ready(e) ? e : undefined
  }
  const reserve = (host: number, work: number) => {
    budget('hostBytes', hostBytes + cacheBytes + encodedBytes + host, limits.hostBytes)
    budget('workBytes', workBytes + work, limits.workBytes)
    budget('totalBytes', workBytes + cacheBytes + work, limits.totalBytes)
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
      budget('cacheBytes', p.decodedBytes, limits.cacheBytes)
      budget('totalBytes', p.decodedBytes, limits.totalBytes)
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
      const full = () =>
        cacheBytes + p.decodedBytes > limits.cacheBytes ||
        workBytes + cacheBytes + p.decodedBytes > limits.totalBytes ||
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
    return [...roots].every((k) => {
      const e = entries.get(k)
      return e && ready(e)
    })
  }
  return {
    add,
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
          pinned.clear()
        },
      }
    },
    stats(): CacheStats {
      return {
        cacheBytes,
        peakBytes,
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
        cacheBytes: limits.cacheBytes - cacheBytes,
        totalBytes: limits.totalBytes - cacheBytes - workBytes,
        workBytes: limits.workBytes - workBytes,
      }
    },
    async flush() {
      await Promise.all([...jobs])
    },
    close() {
      closed = true
      for (const e of entries.values()) drop(e)
    },
  }
}
