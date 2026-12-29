import { fail } from '../../ir/fault'

/** A square page address. Mip zero is the finest, and the coarsest mip has one page. */
export type MaterialPage = Readonly<{ x: number; y: number; mip: number }>
/** Screen coverage in pixels, missing mip levels and waiting ticks drive scheduling. */
export type MaterialDemand = MaterialPage &
  Readonly<{ coverage?: number; missing?: number; wait?: number }>

/** Memory charged to the page table, a complete channel bundle and a running producer. */
export type MaterialPageOptions<T> = Readonly<{
  coarsest: number
  budgetBytes: number
  /** Defaults to four RGBA16F planes with a 128² interior and a four-texel border. */
  pageBytes?: number
  tableBytes?: number
  scratchBytes?: number
  /** Returns a completed bundle after all leases on it have been released. A throwing
   * disposer is counted in releaseFailures and does not prevent subsequent releases. */
  release?: (value: T) => void
}>
/** Stable reference to a published page. Only release it after the last dependent submission. */
export type MaterialLease<T> = Readonly<{
  value: T
  revision: string
  generation: number
  page: MaterialPage
  fallback: boolean
  /** Drops this consumer's reference exactly once. */
  release(): void
}>

/** Byte counts include pending allocations and retained older generations. */
export type MaterialPageStats = Readonly<{
  revision: string | null
  resident: number
  pending: number
  retained: number
  pins: number
  bytes: number
  peakBytes: number
  peakResidentBytes: number
  produced: number
  hits: number
  fallbacks: number
  evictions: number
  deferred: number
  discarded: number
  /** Disposer errors after ownership ended. The cache never retries a possibly freed handle. */
  releaseFailures: number
}>

/** One atomic publication owner per material and device. The producer must resolve only
 * once all channels of a page are ready, freeing its own incomplete work on failure. */
export type MaterialPages<T> = Readonly<{
  /** Reconciles all active views in a single request. Call again without a stopped view's demands.
   * A false result indicates cancellation or no space for the mandatory fallback. */
  update(
    revision: string,
    demands: readonly MaterialDemand[],
    make: (page: MaterialPage, signal: AbortSignal) => Promise<T> | T,
  ): Promise<boolean>
  /** Reads the nearest published ancestor and marks exact and fallback accesses separately. */
  pin(page: MaterialPage): MaterialLease<T> | null
  /** Prevents the active request from publishing. The previous revision remains available. */
  cancel(): void
  /** Drops the device generation and cancels pending work. Leased pages retire on last use. */
  reset(): void
  /** Stops all future updates and retires all pages. */
  close(): void
  /** Reads the current budget and cumulative activity. */
  inspect(): MaterialPageStats
}>

const valid = (n: number) => Number.isSafeInteger(n) && n >= 0
const key = ({ mip, x, y }: MaterialPage) => [mip, y, x].join('/')
const address = ({ mip, x, y }: MaterialPage): MaterialPage => Object.freeze({ mip, x, y })
function check(page: MaterialPage, coarsest: number) {
  const { x, y, mip } = page
  const count = 2 ** (coarsest - mip)
  if (![x, y, mip].every(valid) || mip > coarsest || x >= count || y >= count)
    fail(
      'material.domain',
      ['page'],
      'Address outside the finite material pyramid',
      { x, y, mip },
      'validation',
    )
}

/** Projects a visible UV rectangle within one chart to demand at the closest finer mip.
 * The result is bounded by maxPages before allocating the request list. */
export function materialPageDemand(
  view: Readonly<{
    uv: readonly [number, number, number, number]
    pixels: readonly [number, number]
    coarsest: number
    interior?: number
    maxPages: number
  }>,
): readonly MaterialDemand[] {
  const {
    uv: [u, v, r, b],
    pixels: [width, height],
    coarsest,
    interior = 128,
    maxPages,
  } = view
  if (
    !(0 <= u && u < r && r <= 1 && 0 <= v && v < b && b <= 1) ||
    ![width, height, interior, maxPages].every((n) => valid(n) && n > 0) ||
    !valid(coarsest) ||
    coarsest > 30
  )
    fail(
      'material.domain',
      ['view'],
      'Expected a finite chart rectangle and positive extents',
      {},
      'validation',
    )
  const texels = interior * 2 ** coarsest
  const mip = Math.min(
    coarsest,
    Math.max(
      0,
      Math.floor(Math.log2(Math.min(((r - u) * texels) / width, ((b - v) * texels) / height))),
    ),
  )
  const count = 2 ** (coarsest - mip)
  const x0 = Math.floor(u * count),
    x1 = Math.ceil(r * count),
    y0 = Math.floor(v * count),
    y1 = Math.ceil(b * count)
  if ((x1 - x0) * (y1 - y0) > maxPages)
    fail('material.budget', ['maxPages'], 'Too many visible material pages', { maxPages }, 'validation')
  const demands: MaterialDemand[] = []
  for (let y = y0; y < y1; y++)
    for (let x = x0; x < x1; x++) {
      const dx = Math.min(r, (x + 1) / count) - Math.max(u, x / count)
      const dy = Math.min(b, (y + 1) / count) - Math.max(v, y / count)
      demands.push({
        x,
        y,
        mip,
        coverage: width * height * (dx / (r - u)) * (dy / (b - v)),
        missing: coarsest - mip,
      })
    }
  return demands
}

/** Merges duplicate requests across views and ranks all pages above the required base. */
export function rankMaterialDemand(demands: readonly MaterialDemand[], coarsest: number) {
  return mergeMaterialDemand(demands, coarsest).map(address)
}

/** Preserve ranking inputs for an adaptive request that may be merged with another view. */
export function mergeMaterialDemand(demands: readonly MaterialDemand[], coarsest: number) {
  if (!valid(coarsest) || coarsest > 30)
    fail('material.domain', ['coarsest'], 'Expected between 0 and 30 mip transitions', {}, 'validation')
  const pages = new Map<string, Required<MaterialDemand>>()
  for (const demand of demands) {
    check(demand, coarsest)
    const { coverage = 0, missing = 0, wait = 0 } = demand
    if (![coverage, missing, wait].every((v) => Number.isFinite(v) && v >= 0))
      fail('material.domain', ['demand'], 'Invalid demand priority', {}, 'validation')
    if (demand.mip === coarsest) continue
    const id = key(demand),
      previous = pages.get(id)
    pages.set(id, {
      ...address(demand),
      coverage: coverage + (previous?.coverage ?? 0),
      missing: Math.max(missing, previous?.missing ?? 0),
      wait: Math.max(wait, previous?.wait ?? 0),
    })
  }
  return Array.from(pages.values()).sort(
    (a, b) =>
      b.coverage - a.coverage ||
      b.missing - a.missing ||
      b.wait - a.wait ||
      a.mip - b.mip ||
      a.y - b.y ||
      a.x - b.x,
  )
}

type Entry<T> = {
  page: MaterialPage
  generation: number
  value: T
  pins: number
  used: number
  retired: boolean
}

/** Creates a budgeted virtual page table. A revision identifies every input of the bake,
 * including its committed tick. Producers can run asynchronously but publication is synchronous. */
export function createMaterialPages<T>(options: MaterialPageOptions<T>): MaterialPages<T> {
  const {
    budgetBytes,
    pageBytes = 136 * 136 * 32,
    tableBytes = 0,
    scratchBytes = 0,
    coarsest,
    release,
  } = options
  if (!valid(coarsest) || coarsest > 30)
    fail('material.domain', ['coarsest'], 'Expected between 0 and 30 mip transitions', {}, 'validation')
  if (
    ![budgetBytes, pageBytes, tableBytes, scratchBytes].every(valid) ||
    !pageBytes ||
    pageBytes + tableBytes + scratchBytes > budgetBytes
  )
    fail(
      'material.budget',
      ['budgetBytes'],
      'Budget cannot hold one complete material page',
      { budgetBytes, pageBytes, tableBytes, scratchBytes },
      'validation',
    )

  const base = address({ x: 0, y: 0, mip: coarsest })
  const capacity = Math.floor((budgetBytes - tableBytes - scratchBytes) / pageBytes)
  const table = new Map<string, Entry<T>>()
  let revision: string | null = null
  let serial = 0,
    clock = 0,
    pending = 0,
    allocated = 0,
    retained = 0,
    pins = 0
  let produced = 0,
    hits = 0,
    fallbacks = 0,
    evictions = 0,
    deferred = 0,
    discarded = 0
  let peakBytes = tableBytes,
    peakResidentBytes = 0
  let closed = false
  let resetting = false
  let releaseFailures = 0
  let active: AbortController | undefined
  const bytes = () => tableBytes + allocated * pageBytes + pending * scratchBytes
  function retire(entry: Entry<T>) {
    if (!entry.retired && entry.pins > 0) retained++
    entry.retired = true
    if (!entry.pins) {
      allocated--
      try {
        release?.(entry.value)
      } catch {
        // A disposer cannot roll back an already published revision or strand the
        // rest of a batch. Ownership of this handle has already been returned.
        releaseFailures++
      }
    }
  }
  function cancel() {
    const previous = active
    active = undefined
    previous?.abort()
  }
  function reset() {
    if (resetting) return
    resetting = true
    revision = null
    const old = Array.from(table.values())
    table.clear()
    try {
      cancel()
      for (const entry of old) retire(entry)
    } finally {
      resetting = false
    }
  }
  function pin(page: MaterialPage): MaterialLease<T> | null {
    check(page, coarsest)
    if (revision === null) return null
    let candidate = page
    for (;;) {
      const entry = table.get(key(candidate))
      if (entry) {
        const fallback = candidate.mip !== page.mip
        if (fallback) fallbacks++
        else hits++
        entry.used = ++clock
        entry.pins++
        pins++
        let released = false
        return {
          value: entry.value,
          page: entry.page,
          generation: entry.generation,
          revision,
          fallback,
          release() {
            if (released) return
            released = true
            pins--
            entry.pins--
            if (entry.retired && entry.pins === 0) {
              retained--
              retire(entry)
            }
          },
        }
      }
      if (candidate.mip === coarsest) return null
      candidate = {
        x: Math.floor(candidate.x / 2),
        y: Math.floor(candidate.y / 2),
        mip: candidate.mip + 1,
      }
    }
  }
  async function update(
    next: string,
    demands: readonly MaterialDemand[],
    make: (page: MaterialPage, signal: AbortSignal) => Promise<T> | T,
  ) {
    if (closed || !next)
      fail('material.domain', ['revision'], 'Closed owner or empty revision', {}, 'validation')
    if (resetting) return false
    const requested = rankMaterialDemand(demands, coarsest)
    const scheduled = [base, ...requested.slice(0, capacity - 1)]
    deferred += requested.length + 1 - scheduled.length
    const keep = new Set(scheduled.map(key))
    const previous = active
    const controller = new AbortController()
    active = controller
    // Abort listeners run synchronously. They may reset, close or supersede this request.
    previous?.abort()
    if (active !== controller) return false
    const staged: Entry<T>[] = []
    // Never evict a requested address to stage its own replacement. With no free
    // slot a revision change must wait, preserving the current full-resolution view.
    const same = next === revision
    const victims = Array.from(table.values())
      .filter((e) => !keep.has(key(e.page)))
      .sort((a, b) => a.used - b.used)
    try {
      for (const page of scheduled) {
        if (same && table.has(key(page))) continue
        while (bytes() + pageBytes + scratchBytes > budgetBytes && victims.length) {
          const victim = victims.shift()!
          if (victim.pins > 0) continue
          table.delete(key(victim.page))
          retire(victim)
          evictions++
          if (active !== controller) return false
        }
        if (bytes() + pageBytes + scratchBytes > budgetBytes) {
          deferred++
          if (page === base) return false
          continue
        }
        const generation = ++serial
        pending++
        allocated++
        peakBytes = Math.max(peakBytes, bytes())
        try {
          const value = await make(page, controller.signal)
          staged.push({ value, generation, page, pins: 0, used: ++clock, retired: false })
          produced++
        } catch (error) {
          allocated--
          if (active !== controller) return false
          throw error
        } finally {
          pending--
        }
        if (active !== controller) return false
      }
      const old = same ? [] : Array.from(table.values())
      if (!same) table.clear()
      revision = next
      for (const entry of staged) table.set(key(entry.page), entry)
      staged.length = 0
      peakResidentBytes = Math.max(peakResidentBytes, table.size * pageBytes)
      for (const entry of old) retire(entry)
      return true
    } finally {
      if (active === controller) active = undefined
      discarded += staged.length
      for (const entry of staged) retire(entry)
    }
  }
  return {
    pin,
    update,
    cancel,
    reset,
    close() {
      closed = true
      reset()
    },
    inspect: () => ({
      revision,
      resident: table.size,
      pending,
      retained,
      pins,
      bytes: bytes(),
      peakBytes,
      peakResidentBytes,
      produced,
      hits,
      fallbacks,
      evictions,
      deferred,
      discarded,
      releaseFailures,
    }),
  }
}
