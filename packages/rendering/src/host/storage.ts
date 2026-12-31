import { mipSize, textureBytes } from '../device/shared/size'
import type {
  BufferDescription,
  Device,
  DeviceBuffer,
  DeviceTexture,
  Encoder,
  TextureDescription,
} from '../device/types'
import type { Id, Resource, ExecutionPolicy } from '../ir/types'
import { fault } from '../ir/fault'
import { vertexBinding, type VertexSharing } from './vertices'

type Handle = DeviceTexture | DeviceBuffer
export type StorageShape =
  | Readonly<{ kind: 'texture'; copies: number; description: TextureDescription }>
  | Readonly<{ kind: 'buffer'; copies: number; description: BufferDescription }>

/** The GPU memory behind one resource, or behind several that take turns in it. */
export type Storage = {
  readonly key: string
  shape: StorageShape
  handles: readonly Handle[]
  /** Changes whenever the contents are lost. Never repeats within a renderer. */
  generation: number
  alive: boolean
  budget?: Resource['budget']
  /** What the host wrote into a buffer of draw records, so that the CPU can count them.
   * Missing when a shader may have changed them. */
  records?: Uint32Array
  vertices?: ReturnType<typeof vertexBinding>
}
type Entry = { storage: Storage | null; owners: Set<object> }

/** All GPU memory of a renderer. Storage has a key and as many owners as plans that use it,
 * and is released with its last owner. */
export type StoragePool = Readonly<{
  /** Registers an owner before anything is allocated, so that a plan that takes over from
   * another one keeps what both of them share. */
  claim(key: string, owner: object): void
  release(key: string, owner: object): void
  get(key: string): Storage | null
  /** Allocates or resizes. `grow` keeps larger storage as it is and copies contents along. */
  ensure(
    key: string,
    shape: StorageShape,
    encoder: Encoder | undefined,
    grow: boolean,
    budget?: Resource['budget'],
    sceneVertices?: boolean,
  ): Storage
  admit(requests: readonly StorageRequest[], limits: NonNullable<ExecutionPolicy['limits']>): void
  /** Everything that is allocated now. */
  all(): readonly Storage[]
  /** Frees everything an owner uses, so that the next frame starts from empty storage. */
  drop(owner: object, keep?: ReadonlySet<string>): void
  clear(): void
}>

const same = (a: StorageShape, b: StorageShape): boolean =>
  JSON.stringify([a.kind, a.copies, { ...a.description, label: '' }]) ===
  JSON.stringify([b.kind, b.copies, { ...b.description, label: '' }])

type StorageRequest = Readonly<{
  key: string
  shape: StorageShape
  grow: boolean
  budget?: Resource['budget']
}>
// Device-wide logical byte accounting across renderers. A resize may temporarily
// keep both the source and its replacement alive for the copy.
const deviceStorage = new WeakMap<Device, Set<Storage>>()
/** Creates the pool for one device. */
export function createStoragePool(device: Device, policy?: VertexSharing, epoch = 1): StoragePool {
  const entries = new Map<string, Entry>()
  const live = deviceStorage.get(device) ?? new Set<Storage>()
  deviceStorage.set(device, live)
  let generation = 0
  const allocate = (shape: StorageShape): Handle[] => {
    const handles: Handle[] = []
    try {
      for (let i = 0; i < shape.copies; i++)
        handles.push(
          shape.kind === 'texture'
            ? device.createTexture(shape.description)
            : device.createBuffer(shape.description),
        )
    } catch (error) {
      for (const handle of handles) device.release(handle)
      throw error
    }
    return handles
  }
  const free = (storage: Storage) => {
    live.delete(storage)
    storage.alive = false
    if (storage.vertices) return storage.vertices.release()
    for (const handle of storage.handles) device.release(handle)
    storage.handles = []
  }
  return {
    claim(key, owner) {
      const entry = entries.get(key) ?? { storage: null, owners: new Set() }
      entry.owners.add(owner)
      entries.set(key, entry)
    },
    release(key, owner) {
      const entry = entries.get(key)
      if (!entry?.owners.delete(owner) || entry.owners.size) return
      if (entry.storage) free(entry.storage)
      entries.delete(key)
    },
    get: (key) => entries.get(key)?.storage ?? null,
    admit(requests, limits) {
      const peak = { total: 0, cache: 0, work: 0 }
      const charge = (shape: StorageShape, budget?: Resource['budget']) => {
        const bytes = storageBytes(shape)
        peak.total += bytes
        if (budget) peak[budget] += bytes
      }
      for (const item of live) charge(item.shape, item.budget)
      const seen = new Set<string>()
      for (const { key, shape: wanted, grow, budget } of requests) {
        if (seen.has(key)) throw fault('storage', [key], 'Duplicate physical slot in a reservation.')
        seen.add(key)
        const old = entries.get(key)?.storage
        const shape = grow && old ? grown(old.shape, wanted) : wanted
        if (!old || !same(old.shape, shape)) charge(shape, budget)
        else if (budget && old.budget !== budget) peak[budget] += storageBytes(shape)
      }
      if (
        peak.total > limits.totalBytes ||
        peak.cache > limits.cacheBytes ||
        peak.work > limits.workBytes
      )
        throw fault(
          'executionBudget',
          ['execution', 'limits'],
          'The requested native plan exceeds its declared storage budget.',
          peak,
        )
    },
    ensure(key, wanted, encoder, grow, budget, sceneVertices) {
      const entry = entries.get(key)
      if (!entry) throw fault('storage', [key], 'Storage must be claimed before it is allocated.')
      if (grow && !encoder) throw fault('storage', [key], 'A preserving resize requires an encoder.')
      const old = entry.storage
      if (policy && sceneVertices && wanted.kind === 'buffer') {
        const shape = grow && old ? grown(old.shape, wanted) : wanted
        if (shape.kind !== 'buffer') throw fault('storage', [key], 'Expected a vertex buffer.')
        if (old?.vertices && same(old.shape, shape)) return old
        const vertices = vertexBinding(device, epoch, policy, shape.description)
        if (old) free(old)
        // A new generation causes the scene pack to upload every live range.
        entry.storage = {
          key,
          shape,
          budget,
          generation: ++generation,
          alive: true,
          vertices,
          get handles() {
            return vertices.flush()
          },
        }
        live.add(entry.storage)
        return entry.storage
      }
      if (old?.vertices) throw fault('storage', [key], 'An immutable stream cannot have another writer.')
      if (!old) {
        entry.storage = {
          key,
          shape: wanted,
          budget,
          handles: allocate(wanted),
          generation: ++generation,
          alive: true,
        }
        live.add(entry.storage)
        return entry.storage
      }
      const shape = grow ? grown(old.shape, wanted) : wanted
      if (same(old.shape, shape)) {
        old.budget = budget
        return old
      }
      const handles = allocate(shape)
      const kept = grow && copyContents(old, shape, handles, encoder!)
      for (const handle of old.handles) device.release(handle)
      old.handles = handles
      old.shape = shape
      old.budget = budget
      if (!kept) {
        old.generation = ++generation
        old.records = undefined
      }
      return old
    },
    drop(owner, keep) {
      for (const entry of entries.values())
        if (entry.storage && entry.owners.has(owner) && !keep?.has(entry.storage.key)) {
          free(entry.storage)
          entry.storage = null
        }
    },
    all: () => [...entries.values()].flatMap(({ storage }) => storage ?? []),
    clear() {
      for (const { storage } of entries.values()) if (storage) free(storage)
      entries.clear()
    },
  }
}

/** The larger of two shapes. Views of one world may need different room and usages. */
function grown(old: StorageShape, wanted: StorageShape): StorageShape {
  if (old.kind === 'texture' && wanted.kind === 'texture') {
    const [a, b] = [old.description, wanted.description]
    return {
      ...wanted,
      description: { ...b, store: a.store || b.store, render: a.render || b.render },
    }
  }
  if (old.kind !== 'buffer' || wanted.kind !== 'buffer') return wanted
  const usage = [...new Set([...old.description.usage, ...wanted.description.usage])].sort()
  const bytes = Math.max(old.description.bytes, wanted.description.bytes)
  return { ...wanted, description: { ...wanted.description, bytes, usage } }
}
/** Carries contents over to larger storage. Returns false when the parts do not line up. */
function copyContents(
  old: Storage,
  shape: StorageShape,
  handles: readonly Handle[],
  encoder: Encoder,
): boolean {
  if (old.shape.copies > shape.copies) return false
  if (old.shape.kind === 'buffer' && shape.kind === 'buffer') {
    const { bytes, words } = old.shape.description
    if (words !== shape.description.words) return false
    old.handles.forEach((from, i) =>
      encoder.copyBuffer(from as DeviceBuffer, handles[i] as DeviceBuffer, bytes),
    )
    return true
  }
  if (old.shape.kind !== 'texture' || shape.kind !== 'texture') return false
  const [a, b] = [old.shape.description, shape.description]
  const alike =
    a.format === b.format &&
    a.shape === b.shape &&
    a.width === b.width &&
    a.height === b.height &&
    a.mips === b.mips &&
    a.depth <= b.depth &&
    a.shape !== '3d'
  if (!alike) return false
  old.handles.forEach((from, i) => {
    for (let mip = 0; mip < a.mips; mip++) {
      const [width, height, layers] = mipSize(a, mip)
      encoder.copyTexture(
        { texture: from as DeviceTexture, mip, layer: 0 },
        { texture: handles[i] as DeviceTexture, mip, layer: 0 },
        width,
        height,
        layers,
      )
    }
  })
  return true
}

/** Bytes of all copies, computed from the description. */
export const storageBytes = (shape: StorageShape): number =>
  shape.copies * (shape.kind === 'texture' ? textureBytes(shape.description) : shape.description.bytes)

/** Finds the texture behind a copy of a resource. */
export function textureAt(storage: Storage | null, copy: number, id: Id): DeviceTexture {
  if (storage?.shape.kind !== 'texture' || !storage.handles[copy])
    throw fault('storage', ['resources', id], 'The plan uses a texture copy that does not exist.', {
      copy,
    })
  return storage.handles[copy] as DeviceTexture
}
/** Finds the buffer behind a copy of a resource. */
export function bufferAt(storage: Storage | null, copy: number, id: Id): DeviceBuffer {
  if (storage?.shape.kind !== 'buffer' || !storage.handles[copy])
    throw fault('storage', ['resources', id], 'The plan uses a buffer copy that does not exist.', {
      copy,
    })
  return storage.handles[copy] as DeviceBuffer
}
