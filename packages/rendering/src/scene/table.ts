import type { Buffer } from '../ir/types'
import { elementLayout } from '../shader/layout'

/** Hands out ranges of one large buffer. Capacity only grows, in powers of two. */
export type Ranges = Readonly<{
  allocate(size: number): number
  release(offset: number, size: number): void
  capacity(): number
  used(): number
}>
/** Creates an allocator that takes the first gap that fits and merges gaps on release. */
export function createRanges(): Ranges {
  let gaps: { offset: number; size: number }[] = []
  let end = 0
  let used = 0
  return {
    allocate(size) {
      used += size
      const at = gaps.findIndex((gap) => gap.size >= size)
      if (at < 0) {
        const last = gaps.at(-1)
        // Grow the last gap instead of leaving it behind.
        const offset = last && last.offset + last.size === end ? gaps.pop()!.offset : end
        end = offset + size
        return offset
      }
      const gap = gaps[at]
      const { offset } = gap
      if (gap.size === size) gaps.splice(at, 1)
      else gaps[at] = { offset: offset + size, size: gap.size - size }
      return offset
    },
    release(offset, size) {
      used -= size
      const merged: typeof gaps = []
      for (const gap of [...gaps, { offset, size }].sort((a, b) => a.offset - b.offset)) {
        const last = merged.at(-1)
        if (last && last.offset + last.size === gap.offset) last.size += gap.size
        else merged.push({ ...gap })
      }
      gaps = merged
    },
    capacity: () => powerOfTwo(end),
    used: () => used,
  }
}
/** Rounds up to a power of two that is at least 1. */
export const powerOfTwo = (n: number): number => 2 ** Math.ceil(Math.log2(Math.max(1, n)))

export type Row = Readonly<Record<string, number | readonly number[]>>

/** The CPU copy of a scene buffer. It remembers which elements differ from the GPU, so that a
 * frame uploads only those. */
export type Table = Readonly<{
  /** Fills in fields of an element and returns whether any word of it changed. */
  put(index: number, row: Row): boolean
  read(index: number, field: string): number[]
  /** The words of all elements, for loops that `read` would slow down. `at` gives the first word
   * of a field inside an element of `stride` words. They change as soon as the table grows. */
  words(): Readonly<{
    u32: Uint32Array
    f32: Float32Array
    i32: Int32Array
    stride: number
    at(field: string): number
  }>
  clear(index: number): void
  /** Sets how many elements are in use; elements beyond are not uploaded. */
  resize(count: number): void
  count(): number
  capacity(): number
  markAll(): void
  /** Calls `write` for each run of changed elements and forgets them. */
  flush(write: (byteOffset: number, data: Uint32Array) => void): void
}>

/** Creates the CPU copy of a buffer from its declared fields. */
export function createTable(buffer: Buffer): Table {
  const layout = elementLayout(buffer.fields)
  const words = layout.size / 4
  const fields = new Map(
    layout.fields.map((field) => [
      field.name,
      { at: field.offset / 4, size: field.size / 4, kind: field.type.at(-1) as 'f' | 'i' | 'u' },
    ]),
  )
  // `f32` and friends end in a digit, so their kind is the first letter.
  for (const field of layout.fields)
    if (/^[fiu]32$/.test(field.type)) fields.get(field.name)!.kind = field.type[0] as 'f' | 'i' | 'u'
  let u32 = new Uint32Array(words)
  let f32 = new Float32Array(u32.buffer)
  let i32 = new Int32Array(u32.buffer)
  let used = 0
  const dirty = new Set<number>()
  const reserve = (count: number) => {
    if (count * words <= u32.length) return
    const next = new Uint32Array(powerOfTwo(count) * words)
    next.set(u32)
    u32 = next
    f32 = new Float32Array(next.buffer)
    i32 = new Int32Array(next.buffer)
  }
  return {
    put(index, row) {
      reserve(index + 1)
      if (index >= used) {
        used = index + 1
        dirty.add(index)
      }
      let changed = false
      for (const [name, value] of Object.entries(row)) {
        const field = fields.get(name)!
        const target = field.kind === 'f' ? f32 : field.kind === 'i' ? i32 : u32
        for (let k = 0; k < field.size; k++) {
          const at = index * words + field.at + k
          const before = u32[at]
          target[at] = typeof value === 'number' ? value : value[k]
          if (u32[at] !== before) changed = true
        }
      }
      if (changed) dirty.add(index)
      return changed
    },
    read(index, name) {
      const field = fields.get(name)!
      const source = field.kind === 'f' ? f32 : field.kind === 'i' ? i32 : u32
      const at = index * words + field.at
      return Array.from(source.subarray(at, at + field.size))
    },
    words: () => ({ u32, f32, i32, stride: words, at: (field) => fields.get(field)!.at }),
    clear(index) {
      u32.fill(0, index * words, (index + 1) * words)
      dirty.add(index)
    },
    resize(count) {
      reserve(count)
      used = count
    },
    count: () => used,
    capacity: () => powerOfTwo(used),
    markAll() {
      for (let i = 0; i < used; i++) dirty.add(i)
    },
    flush(write) {
      const list = [...dirty].filter((i) => i < used).sort((a, b) => a - b)
      dirty.clear()
      for (let i = 0; i < list.length;) {
        let last = i
        // A write has a fixed cost of about this many bytes, so close runs are joined.
        while (last + 1 < list.length && (list[last + 1] - list[last] - 1) * words * 4 <= 256) last++
        write(list[i] * words * 4, u32.subarray(list[i] * words, (list[last] + 1) * words))
        i = last + 1
      }
    },
  }
}
