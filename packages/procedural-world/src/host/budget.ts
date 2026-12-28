import { checkTexture, textureBytes, type Device } from '@everlight/rendering/device'
import { sceneBuffers, type RenderWorld } from '@everlight/rendering/host'
import type { ModelArtifact } from 'everlight-engine/modeling'
import type { Landscape } from '../terrain.js'
import { worldBudget } from '../authoring/plan.js'
import { policy, reject, take, type Limits } from '../authoring/schema.js'

type Asset = Landscape | RenderWorld | ModelArtifact | ArrayBufferView
type Handle = Parameters<Device['release']>[0]
type Lease = () => void
const worldLabels = new Set([
  ...Object.values(sceneBuffers).map((b) => b.id),
  'scene.colorTextures',
  'scene.dataTextures',
  'ground.offset',
])
// Frame targets, frozen shadow copies and pooled slot:N attachments are renderer resources.
const dedicated = (label: string) => worldLabels.has(label) || label.startsWith('terrain.')

// Visit only binary asset channels. In particular, model face provenance,
// individual plant instances and road samples are not packed upload buffers.
function buffers(asset: Asset) {
  const found = new Set<ArrayBufferLike>()
  function add(view?: ArrayBufferView) {
    if (view) found.add(view.buffer)
  }
  if (ArrayBuffer.isView(asset)) add(asset)
  else if ('land' in asset) {
    const { raster, area, deposit, water, flow } = asset.land
    for (const data of [
      asset.raster.data,
      raster.data,
      area.data,
      deposit.data,
      water.data,
      flow.order,
      flow.receiver,
      flow.surface,
    ])
      add(data)
  } else {
    for (const mesh of asset.meshes) {
      for (const data of [
        mesh.positions,
        mesh.normals,
        mesh.uvs,
        mesh.indices,
        mesh.tangents,
        mesh.colors,
      ])
        add(data)
      if ('levels' in mesh) for (const level of mesh.levels ?? []) add(level.indices)
    }
    if ('textures' in asset) for (const t of asset.textures) add(t.pixels)
  }
  return found
}

/** One ledger per physical device, shared by every simultaneous view of this world.
 * Device bytes use the backend's logical mip sizes. Private driver residency is not exposed. */
export function worldAllocations(raw: Device, overrides: Partial<Limits> = {}) {
  const budget = worldBudget(policy(overrides))
  const assets = new WeakMap<Asset, ReturnType<typeof buffers>>()
  const live = new Map<Handle, Lease>()
  const released = new WeakSet<Handle>()
  let sharedBytes = 0,
    peakCpuBytes = 0,
    peakDeviceBytes = 0,
    peakSharedBytes = 0,
    owners = 0
  let disposed = false,
    lost = false

  function peak() {
    const { cpuBytes, deviceBytes } = budget.usage()
    peakCpuBytes = Math.max(peakCpuBytes, cpuBytes)
    peakDeviceBytes = Math.max(peakDeviceBytes, deviceBytes)
    peakSharedBytes = Math.max(peakSharedBytes, sharedBytes)
  }
  function ready() {
    if (disposed || lost) reject('stale', [], {}, 'runtime')
  }
  function retain(...roots: Asset[]): Lease {
    ready()
    const leases: Lease[] = []
    const unique = new Set<ArrayBufferLike>()
    try {
      for (const asset of roots) {
        let items = assets.get(asset)
        if (!items) {
          items = buffers(asset)
          assets.set(asset, items)
        }
        for (const buffer of items) {
          if (unique.has(buffer)) continue
          unique.add(buffer)
          leases.push(take(budget.reserve(buffer, buffer.byteLength, 0)))
        }
      }
    } catch (error) {
      for (const release of leases) release()
      throw error
    }
    owners++
    peak()
    let active = true
    return () => {
      if (!active) return
      active = false
      owners--
      for (const release of leases) release()
      leases.length = 0
    }
  }

  function allocate<T extends Handle>(label: string, bytes: number, create: () => T): T {
    ready()
    // Reserve before calling the device. A failed replacement keeps all old leases.
    const world = dedicated(label)
    const refund = world
      ? take(budget.reserve({}, 0, bytes))
      : () => {
          sharedBytes -= bytes
        }
    if (!world) sharedBytes += bytes
    try {
      const handle = create()
      if ('bytes' in handle && handle.bytes !== bytes) {
        raw.release(handle)
        reject('budget', [label], { expected: bytes, actual: handle.bytes }, 'runtime')
      }
      live.set(handle, refund)
      peak()
      return handle
    } catch (error) {
      refund()
      throw error
    }
  }
  function upload(label: string, data: ArrayBufferView, send: () => void) {
    if (!dedicated(label)) return send()
    // Only the payload is touched here. No per-frame walk of the world or model.
    const refund = take(budget.reserve(data.buffer, data.buffer.byteLength, 0))
    try {
      peak()
      send()
    } finally {
      refund()
    }
  }
  function invalidate() {
    lost = true
    for (const [handle, refund] of live) {
      released.add(handle)
      refund()
    }
    live.clear()
  }
  void raw.lost.then(invalidate)
  const device: Device = {
    capabilities: raw.capabilities,
    language: raw.language,
    lost: raw.lost,
    begin: raw.begin.bind(raw),
    idle: raw.idle.bind(raw),
    resize: raw.resize.bind(raw),
    timing: raw.timing.bind(raw),
    ...(raw.measureGroup && { measureGroup: raw.measureGroup.bind(raw) }),
    createTexture(d) {
      checkTexture(d, raw.capabilities)
      return allocate(d.label, textureBytes(d), () => raw.createTexture(d))
    },
    createBuffer(d) {
      return allocate(d.label, d.bytes, () => raw.createBuffer(d))
    },
    async createPipeline(d) {
      ready()
      const pipeline = await raw.createPipeline(d)
      ready()
      live.set(pipeline, () => {})
      return pipeline
    },
    writeBuffer(to, offset, data) {
      upload(to.description.label, data, () => raw.writeBuffer(to, offset, data))
    },
    writeTexture(to, region, data) {
      upload(to.texture.description.label, data, () => raw.writeTexture(to, region, data))
    },
    release(h) {
      if (released.has(h)) return
      raw.release(h)
      released.add(h)
      live.get(h)?.()
      live.delete(h)
    },
    dispose() {
      if (disposed) return
      disposed = true
      try {
        raw.dispose()
      } finally {
        invalidate()
      }
    },
  }
  return {
    device,
    /** Acquire immutable assets once on replacement. Return the last lease after consumption. */
    retain,
    report: () => ({
      ...budget.usage(),
      sharedBytes,
      peakCpuBytes,
      peakDeviceBytes,
      peakSharedBytes,
      handles: live.size,
      owners,
    }),
  }
}
export type WorldAllocations = ReturnType<typeof worldAllocations>
