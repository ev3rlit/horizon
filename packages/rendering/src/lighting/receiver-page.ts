import { observation } from '../engine'
import type { Device } from '../device/types'
import type { HostContext, RenderView } from '../host/types'
import type { RenderWorld } from '../scene/types'
import * as representation from '../representation'
import { bindReceiverSource } from './receivers'
import { memoryBudget } from './cache-budget'

// ScenePack can recycle holes. The display translates world indices to draw
// slots, whereas GI translates the returned tokens in the opposite direction.
const program = representation.compile(
  {
    version: 1,
    subject: 'instance-correspondence',
    offers: [{ id: 'packed', use: 'source.direct@1', from: 'slots', options: {} }],
    demands: ['display', 'receiver'].map((id) => ({ id, requires: ['instanceSlot'], maxLagTicks: 0 })),
  },
  { slots: { provides: ['instanceSlot'] } },
  representation.standard,
)

const MiB = 2 ** 20
type Owner = ReturnType<typeof representation.createBufferResidency>

function mapping(
  owner: Owner,
  budget: ReturnType<typeof memoryBudget>,
  world: RenderWorld,
  slots: readonly number[],
  revision: number,
) {
  const scope = world.id
  const grant = observation.authorize({
    id: scope,
    scope,
    generation: 1,
    fields: ['slots', 'geometry', 'samples'],
    span: [revision, revision + 1],
  })
  const pinned = observation.pin(
    {
      source: 'live',
      scope,
      generation: 1,
      revision,
      at: revision,
      committedThrough: revision,
      producerClock: 'simulation',
      originRevision: 1,
      frameOfReference: 'metres',
      values: { slots, geometry: { world: world.id }, samples: { native: true } },
    },
    grant,
  )
  if (!pinned.ok) return
  const read = pinned.value
  bindReceiverSource(read, world)
  const page = {
    id: 'slots.' + revision,
    output: 'slots',
    quality: 'slot-u32',
    read,
    scope,
    generation: 1,
    at: revision,
    data: new Uint8Array(Uint32Array.from(slots).buffer),
  }
  const bytes = owner.reservationSize(page.data.length)
  const free = [budget.claim(page, bytes), budget.claim(page, bytes), budget.claim(read, bytes * 6)]
  if (free.some((f) => !f)) {
    for (const release of free) release?.()
    read.release()
    return
  }
  const leases: representation.ResidencyLease[] = []
  const reservations = { deviceBytes: bytes, uploadBytes: 0, automatic: false }
  const route = {
    offer: 'packed',
    version: representation.version(read),
    pages: [{ id: page.id, output: 'slots', bytes, ready: true }],
  }
  let closed = false
  let failed = false
  let display: ReturnType<typeof representation.open> | undefined
  let query: ReturnType<typeof representation.query> | undefined
  let active: representation.DisplayCut | undefined
  let pending = 0
  let reserving = true
  function retire() {
    if (closed && !pending && !reserving) for (const release of free) release?.()
  }
  function close() {
    if (closed) return
    closed = true
    display?.close()
    for (const lease of leases) owner.release(lease)
    read.release()
    retire()
  }
  async function reserve() {
    try {
      for (let i = 0; i < 2; i++) {
        const lease = await owner.reserve(page, grant)
        if (closed) {
          owner.release(lease)
          return
        }
        leases.push(lease)
      }
    } catch {
      failed = true
      close()
    } finally {
      reserving = false
      retire()
    }
  }
  const prepared = reserve()
  const proof = (n: number) => representation.published(owner, read, new Map([[page.id, leases[n]]]))
  function select(seq: number, views: readonly RenderView[]) {
    if (closed || !views.length || leases.length !== 2) return
    if (!display) {
      if (!owner.publish(leases)) return
      display = representation.open(program, proof(0))
      display.publish(read)
      query = representation.query(
        program,
        read,
        [{ id: 'gi', demand: 'receiver', routes: [route] }],
        reservations,
        proof(1),
      )
    }
    active =
      display.prepare(
        views.map((view) => ({ id: view.id, demand: 'display', routes: [route] })),
        reservations,
        { seq, deviceGeneration: views[0].deviceGeneration },
      ).selection ?? undefined
    return active
  }
  function submit() {
    if (closed) return
    if (!display) {
      if (leases.length === 2) owner.advance(leases[0])
      return
    }
    if (!query?.valid()) return
    const fences = leases.map((lease) => owner.submit([lease]))
    pending++
    return () => {
      for (const fence of fences) owner.complete(fence)
      pending--
      retire()
    }
  }
  function resolve(c: HostContext) {
    if (!active || !c.display || !query?.valid()) return
    const visible = representation.selected(c) as readonly number[]
    if (active.value(c.display.view, c) !== visible) return
    const array = query.value('gi') as readonly number[]
    if (array.length !== visible.length || array.some((s, i) => s !== visible[i])) return
    return {
      read,
      slots: visible,
      indices: new Map(array.map((slot, i) => [slot, i])),
      valid: query.valid,
      selection: page.id + '.' + c.display.sequence,
    }
  }
  return {
    select,
    submit,
    resolve,
    prepared,
    close,
    slots,
    instances: world.instances,
    meshes: world.meshes,
    surfaces: world.surfaces,
    failed: () => failed,
  }
}

export function receiverDevice(device: Device, limitBytes = 128 * MiB) {
  const owner = representation.createBufferResidency(device, {
    device: 'lighting',
    bytes: limitBytes,
    uploadBytes: 256 * MiB,
    chunkBytes: MiB,
  })
  const budget = memoryBudget(limitBytes)
  const pages = new Map<string, NonNullable<ReturnType<typeof mapping>>>()
  let serial = 0
  function page(c: HostContext) {
    const world = c.world
    const slots = c.optionalInput('scene.instanceSlots') as readonly number[] | undefined
    if (
      !slots?.length ||
      slots.some((slot) => !Number.isSafeInteger(slot) || slot < 0 || slot >= 0xffffff)
    )
      return
    const old = pages.get(world.id)
    if (
      old &&
      !old.failed() &&
      old.slots.length === slots.length &&
      old.instances === world.instances &&
      old.meshes === world.meshes &&
      old.surfaces === world.surfaces &&
      old.slots.every((s, i) => s === slots[i])
    )
      return old
    old?.close()
    pages.delete(world.id)
    const next = mapping(owner, budget, world, slots, ++serial)
    if (next) pages.set(world.id, next)
    return next
  }
  function select(world: RenderWorld, seq: number, views: readonly RenderView[]) {
    const current = pages.get(world.id)
    if (
      current &&
      current.instances === world.instances &&
      current.meshes === world.meshes &&
      current.surfaces === world.surfaces
    )
      return current.select(seq, views)
  }
  function release(world: string) {
    pages.get(world)?.close()
    pages.delete(world)
  }
  function dispose() {
    for (const row of pages.values()) row.close()
    pages.clear()
  }
  void device.lost.then(dispose)
  return { owner, budget, page, select, release, dispose }
}
