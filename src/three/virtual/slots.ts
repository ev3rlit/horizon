import type { Layout } from './packed'

// Reserve exactly the largest N records, plus the immutable roots. Any
// N-page working set fits. Offsets are in 32-bit words, like vertex pulling.
export class PageSlots {
  readonly words: number
  private readonly pinned = new Map<number, number>()
  private readonly slots: { start: number; size: number; id: number }[]

  constructor(
    private layout: Layout,
    budget: number,
  ) {
    let cursor = 0
    for (const id of layout.roots) {
      this.pinned.set(id, cursor)
      cursor += layout.pages[id].size / 4
    }
    this.slots = layout.pages
      .filter((_, i) => !this.pinned.has(i))
      .map((p) => p.size / 4)
      .sort((a, b) => b - a)
      .slice(0, budget)
      .reverse()
      .map((size) => {
        const start = cursor
        cursor += size
        return { start, size, id: -1 }
      })
    this.words = cursor
  }

  claim(
    id: number,
    victim: number | undefined,
    move: (id: number, from: number, to: number, words: number) => void,
  ) {
    const pinned = this.pinned.get(id)
    if (pinned !== undefined) return pinned
    const length = (id: number) => this.layout.pages[id].size / 4
    const required = length(id)
    if (victim !== undefined) this.slots.find((s) => s.id === victim)!.id = -1
    let hole = -1
    // Smallest adequate free range, otherwise the largest free range.
    for (let i = 0; i < this.slots.length; i++) {
      const slot = this.slots[i]
      if (slot.id !== -1) continue
      hole = i
      if (slot.size >= required) break
    }
    if (hole < 0) throw Error('No free survey slot')
    // After an eviction a smaller page may occupy the slot we need.
    // The largest-N invariant guarantees a page that can move down.
    // Every swap strictly increases the available capacity.
    while (this.slots[hole].size < required) {
      const free = this.slots[hole]
      let next = this.slots.length - 1
      while (
        next > hole &&
        (this.slots[next].size <= free.size || length(this.slots[next].id) > free.size)
      )
        next--
      if (next === hole) throw Error('Invalid survey slot assignment')
      const other = this.slots[next]
      move(other.id, other.start, free.start, length(other.id))
      free.id = other.id
      other.id = -1
      hole = next
    }
    const slot = this.slots[hole]
    slot.id = id
    return slot.start
  }
}
