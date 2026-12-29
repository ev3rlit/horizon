import type { Device, DeviceBuffer, DeviceTexture, Rect } from '../device/types'
import type { Storage } from './storage'

/** Where a write goes inside one copy of a storage. */
export type Place =
  | Readonly<{ kind: 'buffer'; offset: number }>
  | Readonly<{ kind: 'texture'; mip: number; layer: number; region: Rect }>
type Waiting = {
  readonly storage: Storage
  readonly generation: number
  readonly copy: number
  readonly place: Place
  readonly bytes: Uint8Array
  /** Bytes of `bytes` that were written already. */
  done: number
  readonly finish: () => void
}

/** Writes to the GPU. Deferred ones are made in order and in pieces, as the budget allows. */
export type Uploads = Readonly<{
  now(storage: Storage, copy: number, place: Place, data: ArrayBufferView): void
  later(storage: Storage, copy: number, place: Place, data: ArrayBufferView, finish: () => void): void
  /** Makes deferred writes for up to `budget` bytes and returns how many it wrote. It writes at
   * least one piece while there is any budget, so a small one slows loading but never stops it. */
  advance(budget: number): number
  pending(): number
  /** Bytes written since the last call. */
  take(): number
}>

const bytesOf = (data: ArrayBufferView) => new Uint8Array(data.buffer, data.byteOffset, data.byteLength)

/** Keeps draw records readable for the CPU. */
function remember(storage: Storage, offset: number, data: Uint8Array) {
  const { description } = storage.shape
  if (!('usage' in description) || !description.usage.includes('indirect')) return
  if ((storage.records?.byteLength ?? 0) < description.bytes) {
    const larger = new Uint32Array(description.bytes / 4)
    if (storage.records) larger.set(storage.records)
    storage.records = larger
  }
  new Uint8Array(storage.records!.buffer).set(data, offset)
}
const crosses = (a: number, sizeA: number, b: number, sizeB: number) => a < b + sizeB && b < a + sizeA
function overlaps(item: Waiting, storage: Storage, copy: number, place: Place, bytes: number): boolean {
  if (item.storage !== storage || item.copy !== copy) return false
  const other = item.place
  if (other.kind === 'buffer')
    return place.kind === 'buffer' && crosses(other.offset, item.bytes.length, place.offset, bytes)
  if (place.kind === 'buffer' || other.mip !== place.mip || other.layer !== place.layer) return false
  const [a, b] = [other.region, place.region]
  return crosses(a.x, a.width, b.x, b.width) && crosses(a.y, a.height, b.y, b.height)
}

/** Creates the upload queue of one device. */
export function createUploads(device: Device): Uploads {
  let queue: Waiting[] = []
  let written = 0
  const write = (storage: Storage, copy: number, place: Place, data: Uint8Array) => {
    if (storage.vertices && place.kind === 'buffer') {
      storage.vertices.write(place.offset, data, (bytes) => {
        written += bytes
      })
      return
    }
    const handle = storage.handles[copy]
    if (place.kind === 'buffer') {
      device.writeBuffer(handle as DeviceBuffer, place.offset, data)
      remember(storage, place.offset, data)
    } else {
      const { mip, layer, region } = place
      device.writeTexture({ texture: handle as DeviceTexture, mip, layer }, region, data)
    }
    written += data.byteLength
  }
  /** Writes the next piece of an entry and returns its size. */
  const step = (item: Waiting, budget: number): number => {
    const left = item.bytes.length - item.done
    if (item.place.kind === 'buffer') {
      const size = Math.min(left, Math.max(4, Math.floor(budget / 4) * 4))
      const { offset } = item.place
      write(
        item.storage,
        item.copy,
        { kind: 'buffer', offset: offset + item.done },
        item.bytes.subarray(item.done, item.done + size),
      )
      item.done += size
      return size
    }
    const { region } = item.place
    const row = item.bytes.length / region.height
    const from = item.done / row
    const rows = Math.min(region.height - from, Math.max(1, Math.floor(budget / row)))
    write(
      item.storage,
      item.copy,
      { ...item.place, region: { ...region, y: region.y + from, height: rows } },
      item.bytes.subarray(item.done, item.done + rows * row),
    )
    item.done += rows * row
    return rows * row
  }
  // Whoever filled the storage writes everything again when it was made anew.
  const isCurrent = ({ storage, generation }: Waiting) =>
    storage.alive && storage.generation === generation
  const complete = (item: Waiting) => {
    while (item.done < item.bytes.length) step(item, Infinity)
    item.finish()
  }
  return {
    now(storage, copy, place, data) {
      const bytes = bytesOf(data)
      // An older write that still waits must not land on top of this one.
      const older = queue.filter((item) => overlaps(item, storage, copy, place, bytes.length))
      if (older.length) {
        queue = queue.filter((item) => !older.includes(item))
        for (const item of older) if (isCurrent(item)) complete(item)
      }
      write(storage, copy, place, bytes)
    },
    later(storage, copy, place, data, finish) {
      queue.push({
        storage,
        generation: storage.generation,
        copy,
        place,
        bytes: bytesOf(data),
        done: 0,
        finish,
      })
    },
    advance(budget) {
      let used = 0
      while (queue.length && used < budget) {
        const [item] = queue
        if (isCurrent(item)) {
          used += step(item, budget - used)
          if (item.done < item.bytes.length) break
          item.finish()
        }
        queue.shift()
      }
      return used
    },
    pending: () => queue.length,
    take() {
      const bytes = written
      written = 0
      return bytes
    },
  }
}
