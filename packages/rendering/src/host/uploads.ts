import type { Device, DeviceBuffer, DeviceTexture, Rect } from '../device/types'
import type { Storage } from './storage'
import { fault } from '../ir/fault'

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
  begin?(sequence: number): void
  now(storage: Storage, copy: number, place: Place, data: ArrayBufferView): void
  later(storage: Storage, copy: number, place: Place, data: ArrayBufferView, finish: () => void): void
  /** Returns the logical prefix written. A strict owner also charges physical padding
   * and defers any indivisible word or row that does not fit the remaining allowance. */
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
export function createUploads(
  device: Device,
  owner?: import('../representation/residency').Residency,
): Uploads {
  if (owner && !owner.accepts(device))
    throw fault('deviceMismatch', ['residency'], 'The buffer owner is bound to a different device.')
  let queue: Waiting[] = []
  let written = 0
  let boundary = -1
  // GL keeps the vertex, index and RGBA32UI storage copies separate.
  // For indirect-only records charge the host device write conservatively.
  const copies = (storage: Storage) => {
    if (!owner || device.language !== 'glsl' || storage.shape.kind !== 'buffer') return 1
    const { usage } = storage.shape.description
    return Math.max(
      1,
      Number(usage.includes('vertex')) +
        Number(usage.includes('index')) +
        Number(usage.includes('storage')),
    )
  }
  const cost = (storage: Storage, place: Place, bytes: number) => {
    if (
      owner &&
      device.language === 'glsl' &&
      place.kind === 'buffer' &&
      storage.shape.kind === 'buffer'
    ) {
      const desc = storage.shape.description
      const tail =
        desc.usage.includes('storage') && place.offset + bytes === desc.bytes
          ? (16 - (desc.bytes % 16)) % 16
          : 0
      return copies(storage) * bytes + tail
    }
    return bytes
  }
  const write = (storage: Storage, copy: number, place: Place, data: Uint8Array) => {
    if (storage.vertices && place.kind === 'buffer') {
      const packedCost = (bytes: number) => cost(storage, { kind: 'buffer', offset: 0 }, bytes)
      storage.vertices.write(
        place.offset,
        data,
        (bytes) => {
          written += packedCost(bytes)
        },
        owner && ((bytes) => owner.charge(packedCost(bytes))),
      )
      return
    }
    const handle = storage.handles[copy]
    const actual = cost(storage, place, data.byteLength)
    owner?.charge(actual)
    if (place.kind === 'buffer') {
      device.writeBuffer(handle as DeviceBuffer, place.offset, data)
      remember(storage, place.offset, data)
    } else {
      const { mip, layer, region } = place
      device.writeTexture({ texture: handle as DeviceTexture, mip, layer }, region, data)
    }
    written += actual
  }
  /** Writes the next piece of an entry and returns its size. */
  const step = (item: Waiting, budget: number): number => {
    const left = item.bytes.length - item.done
    if (item.place.kind === 'buffer') {
      const limit = Math.min(budget, (owner?.remaining() ?? Infinity) / copies(item.storage))
      if (owner && limit < 4) return 0
      let size = Math.min(left, Math.max(4, Math.floor(limit / 4) * 4))
      const { offset } = item.place
      if (
        owner &&
        cost(item.storage, { kind: 'buffer', offset: offset + item.done }, size) > owner.remaining()
      ) {
        // GL may expand the last partial texel. Defer it, not the entire prefix.
        if (size <= 4) return 0
        size -= 4
      }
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
    while (item.done < item.bytes.length)
      if (!step(item, Infinity))
        throw fault('executionBudget', ['uploadBytes'], 'Deferred overlap cannot fit.')
    item.finish()
  }
  return {
    ...(owner && {
      begin(sequence: number) {
        owner.begin(sequence)
        if (boundary !== sequence) {
          written = 0
          boundary = sequence
        }
      },
    }),
    now(storage, copy, place, data) {
      const bytes = bytesOf(data)
      // An older write that still waits must not land on top of this one.
      const older = queue.filter((item) => overlaps(item, storage, copy, place, bytes.length))
      if (older.length) {
        if (owner && !storage.vertices) {
          const required = older.reduce(
            (n, item) =>
              isCurrent(item)
                ? n +
                  cost(item.storage, item.place, item.bytes.length) -
                  copies(item.storage) * item.done
                : n,
            cost(storage, place, bytes.length),
          )
          if (required > owner.remaining())
            throw fault(
              'executionBudget',
              ['residency', 'uploadBytes'],
              'The overlap and its replacement must fit together.',
              { required, remaining: owner.remaining() },
            )
        }
        queue = queue.filter((item) => !older.includes(item))
        for (const item of older) if (isCurrent(item)) complete(item)
      }
      write(storage, copy, place, bytes)
    },
    later(storage, copy, place, data, finish) {
      if (owner) {
        const minimum =
          place.kind === 'texture'
            ? data.byteLength / place.region.height
            : cost(storage, { kind: 'buffer', offset: place.offset + data.byteLength - 4 }, 4)
        if (minimum > owner.stats().uploadBytes)
          throw fault(
            'executionBudget',
            ['uploadBytes'],
            'Retile the upload to fit one complete word or row.',
          )
      }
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
          const allowed = Math.min(budget - used, owner?.remaining() ?? Infinity)
          if (owner) {
            const unit = item.place.kind === 'buffer' ? 4 : item.bytes.length / item.place.region.height
            // Do not force even one row or word if a strict group has no room left.
            if (allowed < unit) break
          }
          used += step(item, allowed)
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
