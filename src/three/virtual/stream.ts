import { absent, checkPayload, headerBytes, readHeader, readDirectory, type Layout } from './packed'
import type { ReadRange } from './residency'
import type { PageSlots } from './slots'

export async function openDirectory(read: ReadRange, signal: AbortSignal) {
  const first = await read(0, headerBytes, signal)
  const { words } = readHeader(first)
  const bytes = new Uint8Array(words * 4)
  bytes.set(first)
  const directory = await read(headerBytes, bytes.length - headerBytes, signal)
  if (directory.length !== bytes.length - headerBytes) throw Error('Truncated directory')
  bytes.set(directory, headerBytes)
  return readDirectory(bytes)
}

export type PageWrite = (slot: number, words: Uint32Array, id: number) => void
type Block = { ids: number[]; abort: AbortController; done: Promise<void> }

// GPU feedback supplies desired detail, never draw arguments. Propagating
// priority through dependencies prevents a tight cache from retaining a
// fine page at the expense of a prerequisite. Equal scores prefer parents.
export function rankRequests(
  layout: Layout,
  feedback: Uint32Array,
  budget: number,
  failed: Set<number>,
) {
  const scores = feedback.slice(0, layout.pages.length)
  if (scores.length !== layout.pages.length) throw Error('Incomplete demand map')
  const blocked = new Uint8Array(scores.length)
  for (let i = 0; i < scores.length; i++) {
    if (failed.has(i) || layout.parents[i].some((v) => blocked[v])) {
      scores[i] = 0
      blocked[i] = 1
    }
  }
  const ids: number[] = []
  for (let i = scores.length - 1; i >= 0; i--) {
    if (scores[i] === 0 || !layout.parents[i].length) continue
    for (const p of layout.parents[i]) scores[p] = Math.max(scores[p], scores[i])
    ids.push(i)
  }
  return ids.sort((a, b) => scores[b] - scores[a] || a - b).slice(0, budget)
}

// GPU slots. No decoded vertex/index cache on the host. The
// caller uploads the validated bytes at this exact word offset. During a
// replacement the old page remains usable until the new one is installed.
export class PackedStream {
  readonly addresses: Uint32Array
  readonly stats = {
    received: 0,
    uploaded: 0,
    requests: 0,
    evictions: 0,
    moves: 0,
    cancelled: 0,
    failed: 0,
    resident: 0,
    missing: 0,
    pending: 0,
  }
  readonly maxWords: number
  readonly ready: Promise<void>
  private readonly controllers = new Set<Block>()
  private readonly resident = new Map<number, number>()
  private readonly unavailable = new Set<number>()
  private readonly life = new AbortController()
  private desired = new Set<number>()
  private readonly pinned: Set<number>
  private notify = false
  revision = 0
  constructor(
    readonly layout: Layout,
    private read: ReadRange,
    private budget: number,
    private concurrency: number,
    private write: PageWrite,
    private invalidate: () => void,
    private compact?: { slots: PageSlots; move: (from: number, to: number, words: number) => void },
  ) {
    if (
      !Number.isSafeInteger(budget) ||
      budget < 0 ||
      !Number.isSafeInteger(concurrency) ||
      concurrency < 1
    )
      throw Error('Invalid stream limits')
    const { pages, roots, slotWords } = layout
    this.pinned = new Set(roots)
    this.budget = Math.min(budget, pages.length - roots.length)
    this.maxWords = compact?.slots.words ?? (this.budget + roots.length) * slotWords
    this.addresses = new Uint32Array(pages.length).fill(absent)
    const first = pages[roots[0]].offset
    const size = roots.reduce((n, i) => n + pages[i].size, 0)
    this.ready = this.fetchBlock(first, size, this.life.signal).then((bytes) => {
      if (this.life.signal.aborted) return
      for (const id of roots) this.install(id, bytes, first)
    })
  }
  private async fetchBlock(offset: number, size: number, signal: AbortSignal) {
    this.stats.requests++
    const bytes = await this.read(offset, size, signal)
    if (bytes.length !== size) throw Error('Truncated stream')
    if (!signal.aborted) this.stats.received += size
    return bytes
  }
  private install(id: number, bytes: Uint8Array, start: number) {
    const page = this.layout.pages[id]
    const rel = page.offset - start
    const words = checkPayload(page, bytes.subarray(rel, rel + page.size))
    let slot = this.resident.size
    let victim: number | undefined
    if (slot === this.pinned.size + this.budget) {
      victim = Array.from(this.resident.keys()).find((i) => !this.pinned.has(i) && !this.desired.has(i))
      if (victim === undefined) throw Error('Page slot budget exhausted')
      slot = this.resident.get(victim)!
      this.resident.delete(victim)
      this.addresses[victim] = absent
      this.stats.evictions++
    }
    const address = this.compact
      ? this.compact.slots.claim(id, victim, (other, from, to, size) => {
          this.compact!.move(from, to, size)
          this.addresses[other] = to
          this.stats.moves++
          this.stats.uploaded += size * 4
        })
      : slot * this.layout.slotWords
    this.write(address, words, id)
    this.stats.uploaded += words.byteLength
    this.resident.set(id, slot)
    this.addresses[id] = address
    this.stats.resident = this.resident.size - this.pinned.size
    this.revision++
  }
  // Static exclusions are installed once, before the first frame. Like
  // failed reads they block dependent pages, but are not stream failures.
  exclude(ids: number[]) {
    if (this.desired.size || this.stats.resident) throw Error('Cannot exclude active pages')
    for (const id of ids) this.unavailable.add(id)
  }
  request(scores: Uint32Array) {
    if (this.life.signal.aborted) return
    this.desired = new Set(rankRequests(this.layout, scores, this.budget, this.unavailable))
    for (const b of this.controllers)
      if (!b.ids.some((id) => this.desired.has(id))) {
        this.controllers.delete(b)
        b.abort.abort()
        this.stats.cancelled++
      }
    this.pump()
  }
  private pump() {
    const pending = new Set<number>()
    for (const b of this.controllers) for (const id of b.ids) pending.add(id)
    const schedule = new Set<number>()
    let missing = 0
    for (const id of this.desired)
      if (!this.resident.has(id) && !this.unavailable.has(id)) {
        if (!pending.has(id)) schedule.add(id)
        missing++
      }
    this.stats.missing = missing
    const { pages } = this.layout
    for (const id of schedule) {
      if (this.controllers.size >= this.concurrency) break
      // Coalesce adjacent requested records. Never pull an unrequested
      // region to make the transfer bigger.
      let a = id,
        b = id,
        size = pages[id].size
      while (
        schedule.has(a - 1) &&
        pages[a - 1].offset + pages[a - 1].size === pages[a].offset &&
        size + pages[a - 1].size <= 256 * 1024
      )
        size += pages[--a].size
      while (
        schedule.has(b + 1) &&
        pages[b].offset + pages[b].size === pages[b + 1].offset &&
        size + pages[b + 1].size <= 256 * 1024
      )
        size += pages[++b].size
      const ids: number[] = []
      for (let i = a; i <= b; i++) {
        ids.push(i)
        schedule.delete(i)
      }
      this.start(ids, pages[a].offset, size)
    }
    this.stats.pending = this.controllers.size
  }
  private start(ids: number[], offset: number, size: number) {
    const abort = new AbortController()
    const damaged = (id: number) => {
      if (!this.unavailable.has(id)) {
        this.unavailable.add(id)
        this.stats.failed++
        this.revision++
      }
    }
    const done = this.fetchBlock(offset, size, abort.signal)
      .then(
        (data) => {
          if (abort.signal.aborted) return
          for (const id of ids)
            if (this.desired.has(id)) {
              try {
                this.install(id, data, offset)
              } catch {
                damaged(id)
              }
            }
        },
        () => {
          if (!abort.signal.aborted) ids.forEach(damaged)
        },
      )
      .finally(() => {
        if (abort.signal.aborted) return
        this.controllers.delete(block)
        this.pump()
        if (!this.notify) {
          this.notify = true
          queueMicrotask(() => {
            this.notify = false
            if (!this.life.signal.aborted) this.invalidate()
          })
        }
      })
    const block = { ids, abort, done }
    this.controllers.add(block)
  }
  async idle() {
    while (this.controllers.size) await Promise.all(Array.from(this.controllers, (b) => b.done))
  }
  dispose() {
    this.life.abort()
    for (const b of this.controllers) b.abort.abort()
    this.controllers.clear()
    this.desired.clear()
    this.resident.clear()
    this.addresses.fill(absent)
    this.stats.pending = this.stats.missing = this.stats.resident = 0
  }
}
