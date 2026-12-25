/** Indexed min-heap. A read-only due traversal also serves advance preflight. */
export class Deadlines<T> {
  #entries: { owner: T; time: number }[] = []
  #positions = new Map<T, number>()

  get first() {
    return this.#entries[0]?.time ?? Infinity
  }

  set(owner: T, time: number) {
    const index = this.#positions.get(owner)
    if (index !== undefined && this.#entries[index]!.time === time) return
    if (time === Infinity) {
      if (index === undefined) return
      const last = this.#entries.pop()!
      this.#positions.delete(owner)
      if (index === this.#entries.length) return
      this.#place(index, last)
      this.#repair(index)
    } else {
      const at = index ?? this.#entries.length
      this.#place(at, { owner, time })
      this.#repair(at)
    }
  }

  due(reached: (time: number) => boolean): T[] {
    const owners: T[] = []
    const visit = (i: number) => {
      const entry = this.#entries[i]
      if (!entry || !reached(entry.time)) return
      owners.push(entry.owner)
      visit(i * 2 + 1)
      visit(i * 2 + 2)
    }
    visit(0)
    return owners
  }

  #place(i: number, entry: { owner: T; time: number }) {
    this.#entries[i] = entry
    this.#positions.set(entry.owner, i)
  }

  #repair(index: number) {
    const entry = this.#entries[index]!
    let i = index
    while (i > 0) {
      const parent = (i - 1) >>> 1
      if (this.#entries[parent]!.time <= entry.time) break
      this.#place(i, this.#entries[parent]!)
      i = parent
    }
    if (i === index) {
      while (i * 2 + 1 < this.#entries.length) {
        let child = i * 2 + 1
        if (
          child + 1 < this.#entries.length &&
          this.#entries[child + 1]!.time < this.#entries[child]!.time
        )
          child++
        if (entry.time <= this.#entries[child]!.time) break
        this.#place(i, this.#entries[child]!)
        i = child
      }
    }
    this.#place(i, entry)
  }
}
