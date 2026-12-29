import type { Application, Target } from './yard'
import { coatIds, coatSize, type CoatId } from './surfaces'

const plane = coatSize * coatSize * 4
export const coatBytes = 3 * plane * coatIds.length

// Some hosts send .gz with Content-Encoding (fetch decodes it), others
// serve the exact file. Decode only a payload that still has a gzip header.
export async function readCoatAtlas(response: Response) {
  if (!response.ok) throw Error('Coatings ' + response.status)
  let bytes = await response.arrayBuffer()
  const header = new Uint8Array(bytes)
  if (bytes.byteLength !== coatBytes && header[0] === 31 && header[1] === 139) {
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))
    bytes = await new Response(stream).arrayBuffer()
  }
  if (bytes.byteLength !== coatBytes) throw Error('Incomplete coating array')
  return new Uint8Array(bytes)
}

// One array slice per map, grouped by material. The graph writes rows top first.
// DataArrayTexture uploads in bottom-first order with no sRGB or alpha conversion.
export function writeCoat(
  bytes: Uint8Array,
  id: CoatId,
  maps: { width: number; color: Uint8Array; wet: Uint8Array; physical: Uint8Array },
) {
  const index = coatIds.indexOf(id)
  const channels = [maps.color, maps.wet, maps.physical]
  if (
    index < 0 ||
    bytes.length !== coatBytes ||
    maps.width !== coatSize ||
    channels.some((c) => c.length !== plane)
  )
    throw Error('Invalid coating tile ' + id)
  const stride = coatSize * 4
  channels.forEach((data, channel) => {
    const offset = plane * (3 * index + channel)
    for (let y = 0; y < coatSize; y++)
      bytes.set(data.subarray(stride * y, stride * (y + 1)), offset + stride * (coatSize - 1 - y))
  })
}

export type LocalEdits = Map<number, readonly Application[]>
export const tableWidth = 256

/** One header (offset and count) per stamped part followed by its ordered
 * layers. Adding a layer never renumbers the triangles or any other part. */
type BaseSlot = Readonly<{ slot: number; extentM: readonly [number, number] }>
export function coatTable(
  targets: readonly Target[],
  edits: LocalEdits,
  bases?: ReadonlyMap<number, BaseSlot>,
) {
  const rows = targets.reduce((n, t) => n + (edits.get(t.index) ?? t.layers).length, targets.length)
  const height = Math.ceil((rows + (bases?.size ?? 0)) / tableWidth)
  const data = new Float32Array(4 * tableWidth * height)
  let offset = targets.length
  for (const { index, layers } of targets) {
    const stack = edits.get(index) ?? layers
    data[4 * index] = offset
    data[4 * index + 1] = stack.length
    for (const { mask, top, amount, follow } of stack) {
      const slot = coatIds.indexOf(top)
      if (slot < 0 || !(amount >= 0 && amount <= 1) || !(follow >= 0 && follow <= 1))
        throw Error('Invalid local finish')
      data.set([mask, slot, amount, follow], 4 * offset++)
    }
  }
  // Extra records never displace or reorder a local coating.
  for (const [index, { slot, extentM }] of bases ?? []) {
    data[4 * index + 2] = offset
    data.set([3 * slot, ...extentM, 0], 4 * offset++)
  }
  return { data, height }
}

/** Independent dry, wet and physical map slices, allocated only for selected parts. */
export function placedBases(targets: readonly Target[], limit = 64) {
  const bases = new Map<number, BaseSlot>()
  const slots = new Set<number>()
  const bytes = 3 * plane
  let pixels = new Uint8Array(bytes)
  function place(
    hit: Target,
    maps?: Parameters<typeof writeCoat>[2],
    extentM?: readonly [number, number],
  ) {
    if (!hit || targets[hit.index] !== hit) throw Error('Stale yard selection')
    const current = bases.get(hit.index)
    if (!maps) {
      if (current) slots.delete(current.slot)
      bases.delete(hit.index)
      return
    }
    const channels = [maps.color, maps.wet, maps.physical]
    if (
      maps.width !== coatSize ||
      channels.some((c) => !(c instanceof Uint8Array) || c.length !== plane) ||
      !extentM ||
      extentM.length !== 2 ||
      !extentM.every((x) => Number.isFinite(x) && x >= 1e-6 && x <= 1e6)
    )
      throw Error('Invalid placement tile or extent')
    let slot = current?.slot
    if (slot === undefined) {
      slot = 0
      while (slots.has(slot)) slot++
      if (slot >= limit) throw Error('No free material placement slices')
    }
    if ((slot + 1) * bytes > pixels.length) {
      const grown = new Uint8Array(Math.min(bytes * limit, pixels.length * 2))
      grown.set(pixels)
      pixels = grown
    }
    const stride = coatSize * 4
    for (const [k, channel] of channels.entries()) {
      const start = slot * bytes + k * plane
      for (let y = 0; y < coatSize; y++)
        pixels.set(channel.subarray(stride * y, stride * (y + 1)), start + stride * (coatSize - 1 - y))
    }
    slots.add(slot)
    bases.set(hit.index, { slot, extentM: [...extentM] })
    return slot
  }
  return {
    place,
    pixels: () => pixels,
    count: () => bases.size,
    table: (edits: LocalEdits) => coatTable(targets, edits, bases),
  }
}

/** Stable display revision for the non-indexed yard mesh. A persisted picker address
 * is invalid when either the triangle order, the chart or the logical stamps change. */
export function yardRevision(yard: ReturnType<typeof import('./yard').buildYard>) {
  let a = 0x811c9dc5,
    b = 0x9e3779b9
  const add = (bytes: Uint8Array) => {
    a = Math.imul(a ^ bytes.length, 16777619)
    for (let i = 0; i < bytes.length; i++) {
      a = Math.imul(a ^ bytes[i], 16777619)
      b = Math.imul(b ^ bytes[i], 1597334677)
    }
  }
  const encoder = new TextEncoder()
  add(encoder.encode(JSON.stringify(yard.targets.map((t) => [t.index, t.part]))))
  for (const { id, geometry } of yard.parts) {
    add(encoder.encode(id))
    for (const key of ['position', 'normal', 'uv', 'coating']) {
      const array = geometry.attributes[key].array
      add(new Uint8Array(array.buffer, array.byteOffset, array.byteLength))
    }
  }
  return 'yard.' + (a >>> 0).toString(36) + '.' + (b >>> 0).toString(36)
}
