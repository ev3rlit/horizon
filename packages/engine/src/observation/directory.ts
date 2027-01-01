/** An immutable key directory. A publication clones the small top level and
 * only the buckets written by that batch. No ancestor chain is retained. */
type Bucket<T> = ReadonlyMap<string, T>
const slot = (key: string) => {
  let hash = 0
  for (let i = 0; i < key.length; i++) hash = Math.imul(hash, 31) + key.charCodeAt(i)
  return hash & 255
}
export class Directory<T = unknown> {
  constructor(
    private readonly buckets: readonly (Bucket<T> | undefined)[] = [],
    readonly size = 0,
  ) {}
  get(key: string) {
    return this.buckets[slot(key)]?.get(key)
  }
  has(key: string) {
    return this.buckets[slot(key)]?.has(key) ?? false
  }
  *keys() {
    for (const b of this.buckets) if (b) yield* b.keys()
  }
  *values() {
    for (const b of this.buckets) if (b) yield* b.values()
  }
  // The same batch determines visibility and invalidation. Only owned, sealed
  // values may enter this internal directory. Undefined denotes a deletion.
  commit(changes: ReadonlyMap<string, T | undefined>) {
    const changed = Object.freeze([...changes.keys()].sort())
    if (!changes.size) return { pages: this, changed }
    const buckets = this.buckets.slice()
    let size = this.size
    for (const [key, value] of changes) {
      const i = slot(key)
      if (buckets[i] === this.buckets[i]) buckets[i] = new Map(buckets[i])
      const b = buckets[i] as Map<string, T>
      const before = b.size
      if (value === undefined) b.delete(key)
      else b.set(key, value)
      size += b.size - before
    }
    return { pages: new Directory<T>(buckets, size), changed }
  }
}
