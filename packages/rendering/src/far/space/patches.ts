import { fail } from '../../ir/fault'
export type DirtyRange = Readonly<{ start: number; end: number }>
/**
 * Scan CPU snapshots bitwise for dirty ranges to upload to a GPU buffer.
 * Each [start, end) counts 32-bit words, so use `writeBuffer(id, 4 * start, next.subarray(start, end))`.
 * Preserve surviving records in their slots before diffing a dense instance list.
 * When the valid length changes inside fixed storage, compare equal-length prefixes
 * and upload any new tail. Limit the draw to the new count.
 * @param previous - Keep the last uploaded snapshot immutable. The same array returns no changes.
 * @param next - A length change selects all of next. Upload in full on first use or generation change.
 * @param mergeGap - Bridge up to this many unchanged words to save calls (nonnegative safe integer).
 * @param alignment - Round ranges outward in words, capped at next.length (positive safe integer).
 */
export function changedWords(
  previous: Float32Array,
  next: Float32Array,
  mergeGap = 0,
  alignment = 1,
): readonly DirtyRange[] {
  if (
    !Number.isSafeInteger(mergeGap) ||
    mergeGap < 0 ||
    !Number.isSafeInteger(alignment) ||
    alignment < 1
  )
    fail('farDelta', [], 'Invalid upload gap or alignment.')
  if (previous === next || !next.length) return []
  if (previous.length !== next.length) return [{ start: 0, end: next.length }]
  // Compare bitwise, including signed zero, NaNs and floats aliasing packed identifiers.
  const a = new Uint32Array(previous.buffer, previous.byteOffset, previous.length)
  const b = new Uint32Array(next.buffer, next.byteOffset, next.length)
  const dirtyRanges: { start: number; end: number }[] = []
  let at = 0
  while (at < b.length) {
    while (at < b.length && a[at] === b[at]) at++
    if (at === b.length) break
    const start = at - (at % alignment)
    while (at < b.length && a[at] !== b[at]) at++
    const end = Math.min(b.length, Math.ceil(at / alignment) * alignment)
    const last = dirtyRanges[dirtyRanges.length - 1]
    if (last && start - last.end <= mergeGap) last.end = end
    else dirtyRanges.push({ start, end })
    at = end
  }
  return dirtyRanges
}

/** Stable slot for a visible quad in an even-sized ring, independent of the
 * previous frame. Per residue modulo Q/2 there are four candidates. The hole
 * removes exactly one, so three dense banks suffice. Only the bank whose slot
 * is borrowed by quadrant 3 changes ownership as the inner window moves. */
export function ringQuad(q: number, x: number, z: number, left: number, bottom: number) {
  const half = q / 2
  const u = ((x % half) + half) % half,
    v = ((z % half) + half) % half
  const bank = (Math.floor(x / half) & 1) + 2 * (Math.floor(z / half) & 1)
  const physical =
    bank !== 3 ? bank : (Math.ceil((left - u) / half) & 1) + 2 * (Math.ceil((bottom - v) / half) & 1)
  return (physical * half + v) * half + u
}

/** A fixed Z-order permutation. Discard out-of-domain addresses so grids such
 * as 257² are dense and both horizontal and vertical strips remain local. */
export function spatialOrder(n: number) {
  const order = new Uint32Array(n * n)
  let at = 0
  function visit(x: number, z: number, width: number) {
    if (x >= n || z >= n) return
    if (width === 1) {
      order[z * n + x] = at++
      return
    }
    const half = width / 2
    visit(x, z, half)
    visit(x + half, z, half)
    visit(x, z + half, half)
    visit(x + half, z + half, half)
  }
  visit(0, 0, 2 ** Math.ceil(Math.log2(n)))
  return order
}
