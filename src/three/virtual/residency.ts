import { decodePage, type Archive, type Cluster } from './archive'

export type ReadRange = (offset: number, size: number, signal: AbortSignal) => Promise<Uint8Array>

export function rangeSource(url: string, bytes?: number): ReadRange {
  let complete: Uint8Array | undefined
  return async (offset, size, signal) => {
    signal.throwIfAborted()
    if (complete) return complete.subarray(offset, offset + size)
    const last = offset + size - 1
    const response = await fetch(url, { headers: { Range: 'bytes=' + offset + '-' + last }, signal })
    if (bytes === undefined && response.status === 206) {
      const length = Number(response.headers.get('Content-Range')?.split('/')[1])
      if (!Number.isSafeInteger(length) || length < offset + size)
        throw Error('Invalid geometry file size')
      bytes = length
    }
    if (
      response.status === 206 &&
      response.headers.get('Content-Range') === 'bytes ' + offset + '-' + last + '/' + bytes
    ) {
      const part = new Uint8Array(await response.arrayBuffer())
      if (part.byteLength === size) return part
    } else if (response.status === 200) {
      const body = new Uint8Array(await response.arrayBuffer())
      // Electron serves a file: range with status 200, no Content-Range
      // and exactly the requested bytes, even for a nonzero file offset.
      if (response.url.startsWith('file:') && body.byteLength === size) return body
      if ((bytes === undefined || body.byteLength === bytes) && offset + size <= body.byteLength) {
        complete = body
        return body.subarray(offset, offset + size)
      }
    }
    throw Error('Invalid geometry byte range')
  }
}

// Pinned roots and a bounded working set of refinement pages. Each submitted
// camera replaces the desired set. A late read cannot install an evicted page.
export class PageCache {
  private readonly roots = new Map<number, Cluster[]>()
  private readonly resident = new Map<number, Cluster[]>()
  private readonly demand = new Map<number, number>()
  private readonly pending = new Map<number, { abort: AbortController; done: Promise<void> }>()
  private readonly failed = new Set<number>()
  private readonly life = new AbortController()
  private readonly order: number[]
  private exportSet?: Map<number, Cluster[]>
  readonly ready: Promise<void>
  readonly stats = {
    received: 0,
    evictions: 0,
    cancelled: 0,
    failed: 0,
    missing: 0,
    requested: 0,
    resident: 0,
    pending: 0,
    bytes: 0,
  }
  constructor(
    readonly archive: Archive,
    private owners: Map<number, number>,
    private read: ReadRange,
    private budget: number,
    private concurrency: number,
    private invalidate: () => void,
  ) {
    this.order = archive.pages.map((_, id) => id)
    const end = archive.variants.reduce((n, v) => n + archive.pages[v.root].size, 0)
    this.ready = read(0, end, this.life.signal)
      .then((bytes) => {
        if (this.life.signal.aborted) return
        for (const v of archive.variants) {
          const p = archive.pages[v.root]
          this.roots.set(v.root, decodePage(p, bytes.subarray(p.offset, p.offset + p.size), v.vertices))
        }
        this.stats.received += bytes.byteLength
      })
      .catch((e) => {
        if (!this.life.signal.aborted) throw e
      })
  }
  // A still must not depend on the order in which preview reads completed.
  async snapshot() {
    const bytes = await this.read(0, this.archive.bytes, this.life.signal)
    this.life.signal.throwIfAborted()
    const set = new Map<number, Cluster[]>()
    for (const [id, count] of this.owners) {
      const p = this.archive.pages[id]
      set.set(id, decodePage(p, bytes.subarray(p.offset, p.offset + p.size), count))
    }
    this.stats.received += bytes.byteLength
    return set
  }
  begin(full?: Map<number, Cluster[]>) {
    this.exportSet = full
    this.demand.clear()
  }
  page(id: number, priority: number) {
    if (this.exportSet) return this.exportSet.get(id)
    if (this.roots.has(id)) return this.roots.get(id)
    if (priority > (this.demand.get(id) ?? -Infinity)) this.demand.set(id, priority)
    return this.resident.get(id)
  }
  end() {
    if (this.exportSet) {
      this.exportSet = undefined
      return
    }
    if (this.life.signal.aborted) return
    const ranked = this.order
      .filter((i) => this.demand.has(i) && !this.failed.has(i))
      .sort((a, b) => this.demand.get(b)! - this.demand.get(a)! || a - b)
    const desired = new Set(ranked.slice(0, this.budget))
    for (const [id, request] of this.pending)
      if (!desired.has(id)) {
        this.pending.delete(id)
        request.abort.abort()
        this.stats.cancelled++
      }
    for (const id of desired) {
      if (this.pending.size >= this.concurrency) break
      if (this.resident.has(id) || this.pending.has(id)) continue
      if (this.resident.size + this.pending.size >= this.budget) {
        const victim = Array.from(this.resident.keys()).find((i) => !desired.has(i))
        if (victim === undefined) break
        this.resident.delete(victim)
        this.stats.evictions++
      }
      this.start(id)
    }
    this.stats.missing = ranked.filter((id) => !this.resident.has(id)).length
    this.stats.requested = this.demand.size
    this.measure()
  }
  private measure() {
    this.stats.pending = this.pending.size
    this.stats.resident = this.resident.size
    this.stats.bytes = 0
    for (const set of [this.resident, this.roots])
      for (const clusters of set.values())
        for (const c of clusters) this.stats.bytes += c.indices.byteLength
  }
  private start(id: number) {
    const abort = new AbortController()
    const page = this.archive.pages[id]
    const done = this.read(page.offset, page.size, abort.signal)
      .then((data) => {
        if (abort.signal.aborted) return
        this.stats.received += data.byteLength
        this.resident.set(id, decodePage(page, data, this.owners.get(id)!))
      })
      .catch(() => {
        if (abort.signal.aborted) return
        this.failed.add(id)
        this.stats.failed++
      })
      .finally(() => {
        if (abort.signal.aborted) return
        this.pending.delete(id)
        this.measure()
        this.invalidate()
      })
    this.pending.set(id, { abort, done })
  }
  async idle() {
    await Promise.all([...this.pending.values()].map((v) => v.done))
  }
  dispose() {
    this.life.abort()
    for (const r of this.pending.values()) r.abort.abort()
    this.pending.clear()
    this.resident.clear()
    this.roots.clear()
    this.demand.clear()
    this.failed.clear()
    this.exportSet = undefined
    this.measure()
  }
}
