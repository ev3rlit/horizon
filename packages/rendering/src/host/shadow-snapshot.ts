import { rangeInput } from '../compile/facts'
import type { Device, DeviceBuffer, Encoder } from '../device/types'
import type { Id, InputValue } from '../ir/types'
import { fault } from '../ir/fault'
import { sceneBuffers } from '../scene/layout'
import type { ScenePack } from '../scene/pack'
import { createTable, type Table } from '../scene/table'
import { retainedTableBytes, type Ticket } from './deformation-retention'
import type { ReadyPlan } from './program'
import type { Room } from './rooms'
import type { Storage, StorageShape } from './storage'

/** Host culling must test the same bounds and draw ranges as the saved vertices. */
function freezeCulling(pack: ScenePack): ScenePack {
  const saved = new Map<string, Table>()
  for (const name of ['instances', 'members', 'batches', 'draws', 'meshes'] as const) {
    const live = pack.table(name)
    const copy = createTable(sceneBuffers[name])
    copy.resize(live.count())
    const { u32, stride } = live.words()
    copy.words().u32.set(u32.subarray(0, live.count() * stride))
    saved.set(name, copy)
  }
  return { ...pack, table: (name) => saved.get(name) ?? pack.table(name) }
}

type Shape = Extract<StorageShape, { kind: 'buffer' }>
/** Retain only the scene inputs read by a split local shadow. The camera pass
 * continues to read live buffers, even on the last frame of the split. */
export function captureShadow(
  cycle: string,
  device: Device,
  ready: ReadyPlan,
  rooms: readonly Room[],
  values: Readonly<Record<Id, InputValue>>,
) {
  const required = new Set<Id>()
  for (const [index, { pass, reads }] of ready.plan.passes.entries()) {
    if (!pass.id.startsWith('shadow.update')) continue
    // Host culling reads CPU tables. Only live shader bindings allocate copies.
    for (const { material, linked } of ready.programs[index]) {
      if (
        pass.type === 'raster' &&
        pass.materials &&
        material &&
        values[rangeInput(pass.materials, material, 'count')] === 0
      )
        continue
      for (const binding of linked.bindings)
        if (binding.kind === 'buffer') required.add(reads[binding.read].read.resource)
    }
    if (pass.type === 'raster') {
      for (const vertex of pass.vertices ?? []) required.add(vertex.buffer)
      if (pass.indices) required.add(pass.indices)
    }
  }
  let bytes = 0,
    transferBytes = 0
  const shapes = new Map<Id, Shape>()
  for (const room of rooms) {
    const id = room.ids.find((name) => name.startsWith('scene.') && required.has(name))
    if (!id) continue
    const count = Number(values[id + '.capacity'])
    if (!Number.isSafeInteger(count)) continue
    const shape = room.shape({ kind: 'buffer', count })
    if (shape.kind !== 'buffer') continue
    const description = { ...shape.description, label: 'shadow.frozen.' + id }
    // Neither the index list nor the vertex attributes need a second texture
    // copy in WebGL. The shadow program only binds these as fixed inputs.
    if (id === 'scene.vertices') description.usage = ['vertex']
    if (id === 'scene.indices') description.usage = ['index']
    shapes.set(id, { ...shape, description })
    const storage = device.language === 'glsl' && description.usage.includes('storage')
    bytes += retainedTableBytes(description.bytes, storage)
    // WebGL copies storage-only tables through PIXEL_PACK_BUFFER. Its final
    // partial texel needs one extra merge buffer until this submission retires.
    if (storage && !description.usage.includes('indirect'))
      transferBytes += Math.ceil(description.bytes / 16) * 16 + (description.bytes % 16 ? 16 : 0)
  }

  const saved = new Map<Id, Storage>()
  let references = 0
  let retired = false
  let captured = false
  let culling: ScenePack | undefined
  let uniforms: Uint8Array | undefined
  function release() {
    if (references) return
    for (const storage of saved.values()) {
      for (const handle of storage.handles) device.release(handle)
      storage.alive = false
    }
    saved.clear()
    culling = undefined
    uniforms = undefined
  }
  function completed() {
    references--
    if (retired) release()
  }
  return {
    cycle,
    bytes,
    transferBytes,
    cull: (pack: ScenePack) => (culling ??= freezeCulling(pack)),
    block: (block: Uint8Array) => (uniforms ??= block),
    storage(id: Id, live: Storage | null, encoder: Encoder): Storage | null {
      const shape = shapes.get(id)
      if (!shape) return live
      const known = saved.get(id)
      if (known) return known
      if (
        captured ||
        live?.shape.kind !== 'buffer' ||
        live.shape.description.bytes < shape.description.bytes
      )
        throw fault('storage', ['resources', id], 'A split shadow lost its captured scene input.')
      // Lazily copy after the corresponding upload, before the first read.
      const handle = device.createBuffer(shape.description)
      const copy: Storage = {
        key: shape.description.label,
        shape,
        handles: [handle],
        alive: true,
        generation: live.generation,
        records: live.records?.slice(),
      }
      saved.set(id, copy)
      encoder.copyBuffer(live.handles[0] as DeviceBuffer, handle, shape.description.bytes)
      return copy
    },
    submitted(ticket?: Ticket) {
      captured = true
      references++
      if (ticket) ticket.completed(completed)
      else {
        try {
          void device.idle().then(completed, () => {})
        } catch {
          // An inconclusive fence cannot retire a handle. Device loss clears it.
        }
      }
    },
    discard() {
      if (!captured) release()
    },
    retire() {
      retired = true
      release()
    },
  }
}
export type ShadowSnapshot = ReturnType<typeof captureShadow>
