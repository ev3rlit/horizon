import { changedWords } from '../far/space/patches'
import type { HostContext } from '../host/types'
import { fail } from '../ir/fault'

/** Opaque immutable records. The page identity, not its position in a
 * particular view's list, names the same records on subsequent submissions. */
export type InstancePage = Readonly<{ words: number; count: number }>
const contents = new WeakMap<InstancePage, Uint32Array>()

/** Copy packed words once. A later mutation of the producer's typed array
 * cannot silently change a published instance record. */
export function instancePage(data: Uint32Array | Float32Array, words: number): InstancePage {
  if (!Number.isSafeInteger(words) || words < 1 || data.length % words)
    fail('instancePage', ['words'], 'Supply whole records with a positive stride in words.')
  const page = Object.freeze({ words, count: data.length / words })
  contents.set(page, new Uint32Array(data.buffer, data.byteOffset, data.length).slice())
  return page
}

type Transfer = Pick<HostContext, 'generation' | 'writeBuffer' | 'afterSubmit'>
type Layout = Readonly<{ buffer: string; words: number; capacity: number }>

/** Pack an unordered, opaque instance set into one dense draw. Create one
 * writer per view and target buffer, in the host module's view state.
 * No transparency order or stable instance_index is promised. Store identity
 * in the record when needed. Only the active prefix is addressed by the draw.
 * The caller declares the destination in its host pass. All writes are charged
 * by the renderer and become the next base only after submission. */
export function instanceBuffer({ buffer, words, capacity }: Layout) {
  if (
    !buffer ||
    !Number.isSafeInteger(words) ||
    words < 1 ||
    !Number.isSafeInteger(capacity) ||
    capacity < 1 ||
    words * capacity > 0x3fffffff
  )
    fail('instancePage', [buffer], 'Invalid packed instance capacity.')
  // A dirty word covers at most 1 KiB, except for a single larger record.
  const block = Math.max(1, Math.floor(256 / words))
  const dirty = new Float32Array(Math.ceil(capacity / block))
  const zero = new Float32Array(dirty.length)
  const packed = new Uint32Array(words * capacity)
  const local = new Uint32Array(capacity)
  const owner: Uint32Array[] = []
  const locations = new Map<InstancePage, Uint32Array>()
  let generation: number | null = null
  let revision = 0,
    adopted = -1

  function write(ctx: Transfer, pages: readonly InstancePage[]) {
    const next = new Set(pages)
    if (next.size !== pages.length) fail('instancePage', [buffer], 'Duplicate instance page.')
    let count = 0
    for (const page of pages) {
      if (!contents.has(page) || page.words !== words)
        fail('instancePage', [buffer], 'Unknown instance page or incompatible stride.')
      count += page.count
    }
    if (count > capacity) fail('instancePage', [buffer], 'Instance draw exceeds capacity.')
    const target = ctx.generation(buffer)
    const full = target === null || target !== generation || adopted !== revision
    const pass = ++revision
    dirty.fill(0)
    // Fill a hole from the last occupied slot. Moving another member of the
    // same departing page is safe because its reverse link changes first.
    for (const [page, slots] of locations) {
      if (next.has(page)) continue
      for (let i = slots.length - 1; i >= 0; i--) {
        const at = slots[i]
        const end = owner.length - 1
        const tail = owner.pop()!
        if (at === end) continue
        packed.copyWithin(at * words, end * words, (end + 1) * words)
        tail[local[end]] = at
        owner[at] = tail
        local[at] = local[end]
        dirty[Math.floor(at / block)] = 1
      }
      locations.delete(page)
    }
    const kept = owner.length
    for (const page of pages) {
      if (locations.has(page)) continue
      const slots = new Uint32Array(page.count)
      const start = owner.length
      packed.set(contents.get(page)!, start * words)
      for (let i = 0; i < page.count; i++) {
        slots[i] = start + i
        owner.push(slots)
        local[start + i] = i
      }
      locations.set(page, slots)
    }
    const send = (first: number, end: number) => {
      if (first < end)
        ctx.writeBuffer(buffer, first * words * 4, packed.subarray(first * words, end * words))
    }
    if (full) send(0, count)
    else {
      if (kept < count) dirty.fill(1, Math.floor(kept / block), Math.ceil(count / block))
      for (const span of changedWords(zero, dirty, 2))
        send(span.start * block, Math.min(count, span.end * block))
    }
    ctx.afterSubmit(() => {
      if (pass === revision) {
        generation = target
        adopted = pass
      }
    })
    return count
  }
  return { write }
}
