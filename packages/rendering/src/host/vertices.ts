import type { BufferDescription, Device, DeviceBuffer } from '../device/types'
import { fault } from '../ir/fault'

/** Declares which renderers are allowed to intern immutable packed vertex data. */
export type VertexSharing = Readonly<{
  scope: string
  quality: string
  /** Admission ceiling for this renderer, including unreleased versions on the same device. */
  maxBytes?: number
}>

type Version = {
  users: number
  bytes: Uint8Array
  handles: readonly DeviceBuffer[]
}
type Ledger = {
  live: Map<string, Set<Version>>
  pending: Set<Version>
  lost: boolean
  returned: number
  freed: number
  uploads: number
}
const ledgers = new WeakMap<Device, Ledger>()
function ledger(device: Device) {
  const prior = ledgers.get(device)
  if (prior) return prior
  const state: Ledger = {
    live: new Map(),
    pending: new Set(),
    lost: false,
    returned: 0,
    freed: 0,
    uploads: 0,
  }
  ledgers.set(device, state)
  void device.lost.then(() => {
    state.lost = true
    for (const versions of state.live.values())
      for (const version of versions) state.returned += version.users
    state.live.clear()
    state.pending.clear()
  })
  return state
}

/** Counts world bindings, actual uploads and completion-delayed releases on this device. */
export function vertexUsage(device: Device) {
  const s = ledgers.get(device)
  let bytes = 0,
    bindings = 0,
    versions = 0,
    pendingBytes = 0
  if (s) {
    for (const group of s.live.values())
      for (const version of group) {
        bytes += version.bytes.length
        bindings += version.users
        versions++
      }
    for (const held of s.pending) pendingBytes += held.bytes.length
  }
  return {
    bytes,
    versions,
    bindings,
    pendingBytes,
    returned: s?.returned ?? 0,
    freed: s?.freed ?? 0,
    uploads: s?.uploads ?? 0,
  }
}

function drop(device: Device, state: Ledger, key: string, version: Version) {
  if (state.lost) return
  state.returned++
  if (--version.users) return
  const group = state.live.get(key)!
  group.delete(version)
  if (!group.size) state.live.delete(key)
  state.pending.add(version)
  // Resolve after the current synchronous encoder has submitted. A failed
  // fence is not permission to release. Device loss clears every old binding.
  void Promise.resolve()
    .then(async () => {
      if (state.lost) return
      await device.idle()
      if (state.pending.delete(version)) {
        device.release(version.handles[0])
        state.freed++
      }
    })
    .catch(() => {})
}

/** Each logical world retains its own offsets. Intern whole packed streams only
 * after all writes preceding a draw, with byte equality as the final check. */
export function vertexBinding(
  device: Device,
  generation: number,
  policy: VertexSharing,
  shape: BufferDescription,
) {
  const state = ledger(device)
  const key = JSON.stringify([policy.scope, policy.quality, generation, device.language, shape])
  let current: Version | undefined
  let draft: Uint8Array | undefined
  let report: ((bytes: number) => void) | undefined
  let admit: ((bytes: number) => void) | undefined
  function flush(): readonly DeviceBuffer[] {
    if (state.lost) throw fault('deviceLost', [], 'Lost vertex device.')
    if (current && !draft) return current.handles
    const bytes = draft ?? new Uint8Array(shape.bytes)
    const group = state.live.get(key) ?? new Set<Version>()
    let next: Version | undefined
    for (const version of group) {
      if (version.bytes.every((b, i) => b === bytes[i])) {
        next = version
        break
      }
    }
    if (!next) {
      if (policy.maxBytes !== undefined) {
        const usage = vertexUsage(device)
        if (bytes.length > policy.maxBytes - usage.bytes - usage.pendingBytes)
          throw fault('executionBudget', ['sharedVertices', 'maxBytes'], 'Vertex budget exhausted.')
      }
      const handle = device.createBuffer(shape)
      try {
        if (draft) {
          admit?.(bytes.length)
          device.writeBuffer(handle, 0, bytes)
          state.uploads++
          report?.(bytes.length)
        }
      } catch (error) {
        device.release(handle)
        throw error
      }
      next = { users: 0, bytes, handles: [handle] }
      group.add(next)
      state.live.set(key, group)
    }
    if (current !== next) {
      next.users++
      if (current) drop(device, state, key, current)
      current = next
    }
    report = admit = draft = undefined
    return next.handles
  }
  return {
    flush,
    write(
      offset: number,
      data: Uint8Array,
      account: (bytes: number) => void,
      reserve?: (bytes: number) => void,
    ) {
      if (offset % 4 || data.byteLength % 4 || offset < 0 || offset + data.length > shape.bytes)
        throw fault('storage', ['scene.vertices'], 'Invalid vertex range.')
      draft ??= current?.bytes.slice() ?? new Uint8Array(shape.bytes)
      draft.set(data, offset)
      report = account
      admit = reserve
    },
    release() {
      if (current) drop(device, state, key, current)
      current = draft = report = admit = undefined
    },
  }
}
