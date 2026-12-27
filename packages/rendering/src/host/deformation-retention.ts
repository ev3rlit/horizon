import type { Device } from '../device/types'
import { EngineFault, issue } from '../engine'
import type { InputValue } from '../ir/types'
import type { RenderWorld } from '../scene/types'
import type { Deformations, DeformationRow } from '../scene/deformation'
import { layoutOf } from '../scene/indexed-deformation'
import { bufferTextureWidth } from '../shader/view'

/** Per-device upper bounds. Supplying an empty object opts into the backend test profile. */
export type DeformationRetention = Readonly<{ bytes?: number; samples?: number; groups?: number }>
type Limits = Required<DeformationRetention>
type Hold = Readonly<{
  owner: object
  world: string
  data: Deformations
  transferBytes: number
  viewBytes: number
  surfaceBytes: number
  historyBytes: number
}>
type HeldView = { accepted: Hold; cycles: Map<string, Hold> }
type Group = Set<Hold>
type Registry = { accepted: Map<object, HeldView>; pending: Map<Group, number>; lost: boolean }
const devices = new WeakMap<Device, Registry>()
function usage(store: Registry, added: readonly Hold[] = []) {
  const references = new Set<Hold>(added)
  for (const view of store.accepted.values()) {
    references.add(view.accepted)
    for (const h of view.cycles.values()) references.add(h)
  }
  let transfer = added.reduce((sum, h) => sum + h.transferBytes, 0)
  for (const [group, bytes] of store.pending) {
    transfer += bytes
    for (const h of group) references.add(h)
  }
  const placements = new Map<string, Set<DeformationRow>>()
  const surfaces = new Set<Deformations>()
  let bytes = transfer,
    historyBytes = 0,
    samples = 0,
    peak = 0
  for (const h of references) {
    // Surface ranges belong to a world. Camera-relative rows are separate per view/upload.
    bytes += h.viewBytes
    historyBytes += h.historyBytes
    if (!surfaces.has(h.data)) {
      bytes += h.surfaceBytes
      surfaces.add(h.data)
    }
    for (const row of h.data.instances) {
      const id = JSON.stringify([h.world, h.data.scope, h.data.generation, row.instance, row.generation])
      const batch = placements.get(id) ?? new Set<DeformationRow>()
      if (!batch.has(row)) samples++
      batch.add(row)
      placements.set(id, batch)
      peak = Math.max(peak, batch.size)
    }
  }
  return {
    bytes,
    historyBytes,
    samples,
    peak,
    groups: store.pending.size + Number(added.length > 0),
    views: store.accepted.size,
  }
}
/** Read the opt-in device ledger without polling a fence. Bytes describe held streams, not driver residency. */
export function deformationUsage(device: Device) {
  const state = devices.get(device)
  return state ? usage(state) : { bytes: 0, historyBytes: 0, samples: 0, peak: 0, groups: 0, views: 0 }
}
function capacity(context: Record<string, number>): never {
  throw new EngineFault(issue('animation.capacity', { path: ['deformations', 'retention'], context }))
}
function limits(device: Device, requested: DeformationRetention): Limits {
  const gpu = device.language === 'wgsl'
  const profile = { bytes: (gpu ? 64 : 32) * 1024 * 1024, samples: gpu ? 8 : 6, groups: gpu ? 2 : 1 }
  for (const key of ['bytes', 'groups', 'samples'] as const) {
    const n = requested[key] ?? profile[key]
    if (!Number.isSafeInteger(n) || n < 0) capacity({ [key]: n })
    profile[key] = Math.min(n, profile[key])
  }
  return profile
}
/** Count the padded RGBA32UI texture rows on GL or native buffer bytes on WebGPU. */
export function retainedTableBytes(bytes: number, gl: boolean) {
  if (!gl || !bytes) return bytes
  const count = Math.ceil(bytes / 16),
    width = Math.min(count, bufferTextureWidth)
  return width * Math.ceil(count / width) * 16
}
export type Candidate = Hold | undefined
export type Ticket = Readonly<{
  submitted(h: Candidate, cycles: readonly string[] | null): void
  completed(release: () => void): void
  close(): void
}>
export type Retention = ReturnType<typeof createRetention>
/** Share outstanding queue references across all opted-in renderers on this device generation. */
export function createRetention(device: Device, requested: DeformationRetention) {
  const limit = limits(device, requested)
  let registry = devices.get(device)
  if (!registry) {
    const created: Registry = { accepted: new Map(), pending: new Map(), lost: false }
    devices.set(device, created)
    void device.lost.then(() => {
      created.lost = true
      created.accepted.clear()
      created.pending.clear()
    })
    registry = created
  }
  const state = registry
  const gl = device.language === 'glsl'
  function candidate(
    owner: object,
    world: RenderWorld,
    inputs: Readonly<Record<string, InputValue>>,
    shadowBytes = 0,
    transferBytes = 0,
  ): Candidate {
    const data = world.deformations
    if (!data?.instances.length) return
    const corners = data.instances.reduce((n, r) => n + r.sample.corners.length, 0)
    const count = data.instances.reduce(
      (n, r) => n + (layoutOf(r)?.representatives.length ?? r.sample.corners.length),
      0,
    )
    const rows = Number(inputs['scene.deformations.capacity'])
    const operands = Number(inputs['scene.vertexOperands.capacity'] ?? 0)
    if (!Number.isSafeInteger(rows) || !Number.isSafeInteger(operands) || rows < count || operands < 0)
      capacity({ rows, operands })
    const viewBytes =
      retainedTableBytes(rows * 16, gl) + retainedTableBytes(operands * 16, gl) + shadowBytes
    const surfaceBytes =
      count * 32 +
      corners * 4 +
      (gl ? retainedTableBytes(count * 32, true) + retainedTableBytes(corners * 4, true) : 0)
    return {
      owner,
      world: world.id,
      data,
      viewBytes,
      surfaceBytes,
      transferBytes,
      historyBytes: corners * 24,
    }
  }
  function reserve(candidates: readonly Candidate[]): Ticket | undefined {
    const proposed = candidates.filter((h): h is Hold => !!h)
    if (!proposed.length) return
    const used = usage(state, proposed)
    if (
      state.lost ||
      used.bytes > limit.bytes ||
      used.peak > limit.samples ||
      used.groups > limit.groups
    )
      capacity({ ...used, maxBytes: limit.bytes, maxSamples: limit.samples, maxGroups: limit.groups })
    const group = new Set(proposed)
    state.pending.set(
      group,
      proposed.reduce((n, h) => n + h.transferBytes, 0),
    )
    let transferred = 0
    const sent = new Set<Hold>()
    let closed = false
    const callbacks: (() => void)[] = []
    return {
      completed(release) {
        callbacks.push(release)
      },
      submitted(h, cycles) {
        if (!h || state.lost || closed) return
        const old = state.accepted.get(h.owner)
        transferred += h.transferBytes
        sent.add(h)
        if (old) {
          sent.add(old.accepted)
          for (const previous of old.cycles.values()) sent.add(previous)
        }
        // An uncertain submission holds references but cannot become view history.
        if (!cycles) {
          state.accepted.delete(h.owner)
          return
        }
        const pins = new Map<string, Hold>()
        for (const id of cycles) pins.set(id, old?.cycles.get(id) ?? h)
        state.accepted.set(h.owner, { accepted: h, cycles: pins })
      },
      close() {
        if (closed) return
        closed = true
        state.pending.delete(group)
        if (!sent.size || state.lost) return
        state.pending.set(sent, transferred)
        // A queue failure is not proof of completion. Only device loss can retire
        // such a ticket; no new writes may recycle its still-referenced range.
        try {
          void device.idle().then(
            () => {
              state.pending.delete(sent)
              if (!state.lost) for (const release of callbacks) release()
            },
            () => {},
          )
        } catch {
          // Keep the ticket until loss, as for a rejected asynchronous fence.
        }
      },
    }
  }
  return { candidate, reserve, forget: (owner: object) => state.accepted.delete(owner) }
}
