import { farSpace } from '@everlight/rendering/host'

// Two vec4 attributes. The layout is immutable for the life of a survey.
const stride = 8
export function directory(pages: readonly Float32Array[]) {
  const offsets = new Uint32Array(pages.length + 1)
  for (let i = 0; i < pages.length; i++) offsets[i + 1] = offsets[i] + pages[i].length / stride
  const owner = new Uint32Array(offsets[pages.length])
  for (let i = 0; i < pages.length; i++) owner.fill(i, offsets[i], offsets[i + 1])
  return { pages, offsets, owner }
}

// Keep surviving instances in their previous slots whenever the new draw can
// address them. Only entrants and survivors beyond the new end need holes.
// Each source page must be visited at most once between successive pack calls.
export function resident({ pages, offsets, owner }: ReturnType<typeof directory>) {
  const slot = new Uint32Array(owner.length)
  const previousId = new Uint32Array(owner.length)
  const pending = new Uint32Array(owner.length)
  let count = 0
  let previous = new Float32Array()
  function include(page: number, minimumRadius = 0) {
    const data = pages[page]
    const base = offsets[page]
    for (let j = 0; j < data.length; j += stride) {
      if (minimumRadius === 0 || data[j + 3] > minimumRadius) pending[count++] = base + j / stride
    }
  }
  function pack() {
    const length = count
    count = 0
    const keep = new Uint8Array(length)
    let fresh = 0
    for (let i = 0; i < length; i++) {
      const id = pending[i]
      const old = slot[id]
      // An evicted ID can point at a slot now occupied by another source.
      if (old < length && old * stride < previous.length && previousId[old] === id) keep[old] = 1
      else pending[fresh++] = id
    }
    if (!fresh && previous.length === length * stride) return previous
    const next = new Float32Array(length * stride)
    next.set(previous.subarray(0, next.length))
    let cursor = 0
    for (let i = 0; i < length; i++) {
      if (keep[i]) continue
      const id = pending[cursor++]
      const page = owner[id]
      const from = (id - offsets[page]) * stride
      const data = pages[page]
      for (let k = 0; k < stride; k++) next[i * stride + k] = data[from + k]
      previousId[i] = id
      slot[id] = i
    }
    previous = next
    return next
  }
  return { include, pack }
}

// All buffers have fixed capacity. A shorter draw need not clear its tail.
// Compare against the last adopted snapshot, even if selection skipped frames.
export function uploadRanges(previous: Float32Array | undefined, next: Float32Array) {
  if (!next.length || previous === next) return []
  if (!previous?.length) return [{ start: 0, end: next.length }]
  const common = Math.min(previous.length, next.length)
  const gap = 96
  const spans = farSpace.changedWords(
    previous.subarray(0, common),
    next.subarray(0, common),
    gap,
    stride,
  )
  if (common === next.length) return spans
  const last = spans.at(-1)
  return last && common - last.end <= gap
    ? [...spans.slice(0, -1), { start: last.start, end: next.length }]
    : [...spans, { start: common, end: next.length }]
}
