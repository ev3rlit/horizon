import { z } from 'zod'
import {
  component,
  entity,
  event,
  when,
  set,
  scene,
  clock,
  world,
  runtime,
  ref,
  random,
} from 'everlight-engine'
import {
  compileScene,
  createSceneState,
  group,
  scene as scene3d,
} from '../../../packages/engine/src/scene/index'
import type { World } from '../../../packages/engine/src/world'
import type { Control, Device, Overlays, Station, Values } from './types'

const id = z.string().regex(/^[a-zA-Z][a-zA-Z0-9_-]{0,47}$/)
const position = z.tuple([
  z.number().min(-18).max(18),
  z.number().min(0).max(7),
  z.number().min(-14).max(14),
])
const placement = z.strictObject({ id, scene: id, position, yaw: z.number().finite() })
export const recipe = z.strictObject({
  kind: z.literal('everlight.motion-assembly'),
  version: z.literal(1),
  world: id,
  instance: id,
  spawn: position,
  placements: z.array(placement).min(1).max(24),
  sockets: z.array(placement).max(8).optional(),
})
export type Layout = z.infer<typeof recipe>
export type Input = { tick: number; id: string; key: string; value: number; generation: number }
export type Entry = {
  device: Device
  view: Station
  values: Values
  initial: Values
  generation: number
}
export const defaults = (d: Device): Values =>
  Object.fromEntries(d.controls.map((c) => [c.key, c.initial]))
export function snap(c: Control, n: number) {
  if (!Number.isFinite(n)) throw Error(c.label + '에 유한한 수를 입력하세요.')
  return +Math.max(c.min, Math.min(c.max, c.min + Math.round((n - c.min) / c.step) * c.step)).toFixed(6)
}
function validAssembly(device: Device, values: Values) {
  if (device.id === 'bench' && values.socket === 2 && !values.tail)
    throw Error('꼬리 부착점이 없습니다.')
}
export function placed(doc: World, layout: Layout): Layout {
  const sockets = layout.sockets ?? []
  const used = new Set(layout.placements.map((p) => p.id))
  const extras = sockets.filter((p) => {
    if (used.has(p.id)) throw Error('중복 배치 ' + p.id)
    used.add(p.id)
    return doc.simulation?.game.entities.some((e) => e.id === p.id)
  })
  return { ...layout, sockets: undefined, placements: [...layout.placements, ...extras] }
}
export function duplicate(doc: World, layout: Layout, source: string, target: string, values: Values) {
  const current = placed(doc, layout).placements.find((p) => p.id === source)
  const slot = layout.sockets?.find((p) => p.id === target)
  if (!current || !slot || slot.scene !== current.scene) throw Error('서로 맞지 않는 배치입니다.')
  const next = structuredClone(doc)
  const entities = next.simulation?.game.entities
  const row = entities?.find((e) => e.id === source)
  if (!entities || !row || entities.some((e) => e.id === target))
    throw Error('사용할 수 없는 배치 ' + target)
  entities.push({ ...structuredClone(row), id: target })
  return edited(next, target, values)
}
export function controls(doc: World, layout: Layout, devices: Device[]) {
  const result = new Map<string, { device: Device; initial: Values }>()
  for (const p of placed(doc, layout).placements) {
    if (result.has(p.id)) throw Error('중복 배치 ' + p.id)
    const device = devices.find((d) => d.id === p.scene)
    const row = doc.simulation?.game.entities.find((e) => e.id === p.id)
    if (!row || !device) throw Error('배치와 월드 원본을 확인하세요. ' + p.id)
    const initial = defaults(device)
    for (const c of device.controls) {
      if (c.action) continue
      const field = row.components.find((f) => f.id === c.key)
      if (
        field?.kind !== 'component' ||
        typeof field.initial !== 'number' ||
        field.initial < c.min ||
        field.initial > c.max ||
        Math.abs(snap(c, field.initial) - field.initial) > 1e-5
      )
        throw Error(p.id + '.' + c.key + ' 초기값을 확인하세요.')
      initial[c.key] = field.initial
    }
    validAssembly(device, initial)
    result.set(p.id, { device, initial })
  }
  return result
}
export function edited(doc: World, id: string, values: Values) {
  const next = structuredClone(doc)
  const row = next.simulation?.game.entities.find((r) => r.id === id)
  if (!row) throw Error('배치 없음 ' + id)
  for (const part of row.components)
    if (part.kind === 'component' && Object.hasOwn(values, part.id)) part.initial = values[part.id]
  return next
}
export function placementState(layout: Layout) {
  return createSceneState(
    compileScene(
      scene3d(
        layout.placements.map((p) => group(p.id, { position: p.position, rotation: [0, p.yaw, 0] })),
      ),
    ),
  )
}
// Each placement receives a separate inbox and values, including repeated instances of one device.
export function createMachine(layout: Layout, devices: Device[], seed: number) {
  const defs = devices
    .filter((d) => layout.placements.some((p) => p.scene === d.id))
    .map((d) =>
      scene.define(
        d.id,
        entity.define(
          'dial',
          d.controls.map((c) => component.define(c.key, c.initial)),
          d.controls.map((c) => when(event.received(c.key), set(c.key, event.value()))),
        ),
      ),
    )
  const project = runtime.define(
    defs,
    world.define(
      layout.world,
      entity.define('visitor', component.value(0)),
      layout.placements.map((p) => scene.place(p.scene, p.id)),
    ),
    world.instance(layout.instance, layout.world, clock.manual(60), random.seed(seed)),
  )
  const session = runtime.run(project)
  const host = runtime.host(session)
  const h = host.list()[0]
  const copies = new Map(host.scenes(h).map((p) => [p.id, p]))
  return {
    apply(inputs: { id: string; key: string; value: number }[]) {
      for (const { id, key, value } of inputs) host.postScene(copies.get(id)!, key, value)
      host.step(h, 1)
      return inputs.map(({ id, key }) => Number(host.readScene(copies.get(id)!, ref('dial', key))))
    },
    close: () => runtime.close(session),
  }
}

export class Hall {
  readonly items = new Map<string, Entry>()
  readonly show: Overlays = { bones: false, contacts: false, surface: false }
  layout: Layout
  structure = 0
  poses
  private machine: ReturnType<typeof createMachine>
  private pending: Input[] = []
  // Native range inputs restore their controlled value after every key. Keep the
  // user's last requested component visible until the simulation consumes it.
  private requested = new Map<string, Values>()
  sliders(id: string) {
    return this.requested.get(id) ?? this.items.get(id)!.values
  }
  tick = 0
  ballOwner: 'drop' | 'bench' = 'drop'
  log: Input[] = []
  snapshots: { tick: number; id: string; facts: ReturnType<Station['read']> }[] = []
  focus: string
  constructor(
    private source: Layout,
    private devices: Device[],
    doc: World,
  ) {
    const layout = (this.layout = placed(doc, source))
    this.poses = placementState(layout)
    this.focus = layout.placements[0].id
    for (const [id, item] of controls(doc, layout, devices)) {
      this.items.set(id, {
        ...item,
        view: item.device.create(),
        values: { ...item.initial },
        generation: 1,
      })
    }
    this.machine = createMachine(layout, devices, doc.seed)
    this.initialize()
  }
  private initialize() {
    const inputs = [...this.items].flatMap(([id, a]) =>
      Object.entries(a.initial).map(([key, value]) => ({ id, key, value })),
    )
    this.machine.apply(inputs)
    for (const a of this.items.values()) {
      a.view.reset()
      a.view.step(a.values, 0, this.show)
    }
  }
  restart(doc: World, replay: Input[] = []) {
    const layout = placed(doc, this.source)
    const next = controls(doc, layout, this.devices)
    const replacement = createMachine(layout, this.devices, doc.seed)
    const changed = next.size !== this.items.size || [...next.keys()].some((id) => !this.items.has(id))
    if (changed) {
      for (const [id, a] of this.items)
        if (!next.has(id)) {
          a.view.dispose?.()
          this.items.delete(id)
        }
      for (const [id, a] of next)
        if (!this.items.has(id)) {
          this.items.set(id, { ...a, view: a.device.create(), values: { ...a.initial }, generation: 1 })
        }
      if (!this.items.has(this.focus)) this.focus = layout.placements[0].id
      this.layout = layout
      this.poses = placementState(layout)
      this.structure++
    }
    this.transfer(false)
    this.machine.close()
    this.machine = replacement
    this.tick = 0
    this.requested.clear()
    this.pending = [...replay]
    this.log = []
    this.snapshots = []
    for (const [id, a] of this.items) {
      a.initial = next.get(id)!.initial
      a.values = { ...a.initial }
      a.generation = 1
    }
    this.initialize()
  }
  request(id: string, key: string, value: number) {
    const entry = this.items.get(id)
    if (!entry) throw Error('사라진 배치 ' + id)
    const control = entry.device.controls.find((c) => c.key === key)
    if (control) value = snap(control, value)
    else if (!['$reset', '$default', '$send', '$return'].includes(key))
      throw Error('사라진 조작점 ' + key)
    const generation =
      entry.generation +
      this.pending.filter(
        (a) => a.id === id && a.tick === this.tick + 1 && ['$reset', '$default'].includes(a.key),
      ).length
    const record = { id, key, value, tick: this.tick + 1, generation }
    this.pending = this.pending.filter((r) => r.tick <= record.tick)
    this.pending.push(record)
    if (control) this.requested.set(id, { ...this.sliders(id), [key]: value })
    if (key === '$default') this.requested.set(id, { ...entry.initial })
  }
  frame() {
    this.requested.clear()
    const next = this.tick + 1
    const actions = this.pending.filter((r) => r.tick === next)
    this.pending = this.pending.filter((r) => r.tick > next)
    // Validate the whole tick before any transfer, reset or scene mutation.
    const drafts = new Map<string, { values: Values; generation: number }>()
    for (const a of actions) {
      const target = this.items.get(a.id)
      if (!target) throw Error('사라진 배치 ' + a.id)
      if ((a.key === '$send' && a.id !== 'drop') || (a.key === '$return' && a.id !== 'bench'))
        throw Error('공을 전달할 수 없는 배치 ' + a.id)
      const draft = drafts.get(a.id) ?? { values: { ...target.values }, generation: target.generation }
      if (draft.generation !== a.generation)
        throw Error('배치가 변경되어 입력을 적용할 수 없습니다. ' + a.id)
      if (a.key === '$reset' || a.key === '$default') {
        draft.generation++
        if (a.key === '$default') draft.values = { ...target.initial }
      } else if (a.key !== '$send' && a.key !== '$return') {
        const c = target.device.controls.find((c) => c.key === a.key)
        if (!c || !Number.isFinite(a.value) || a.value < c.min || a.value > c.max)
          throw Error('올바르지 않은 조작점 ' + a.key)
        draft.values[a.key] = a.value
      }
      drafts.set(a.id, draft)
    }
    for (const [id, draft] of drafts) validAssembly(this.items.get(id)!.device, draft.values)
    const changes: Input[] = []
    for (const a of actions) {
      const target = this.items.get(a.id)
      if (!target || target.generation !== a.generation)
        throw Error('배치가 변경되어 입력을 적용할 수 없습니다. ' + a.id)
      if (a.key === '$reset' || a.key === '$default') {
        for (let i = changes.length - 1; i >= 0; i--)
          if (changes[i].id === a.id) {
            target.values[changes[i].key] = changes[i].value
            changes.splice(i, 1)
          }
        target.generation++
        if (a.key === '$default') target.values = { ...target.initial }
        for (const c of target.device.controls) {
          if (c.action) target.values[c.key] = 0
          changes.push({ ...a, key: c.key, value: target.values[c.key] })
        }
        target.view.reset()
        target.view.step(target.values, 0, this.show)
      } else if (a.key === '$send' || a.key === '$return') {
        this.transfer(a.key === '$send')
      } else {
        if (!target.device.controls.some((c) => c.key === a.key))
          throw Error('조작점이 사라졌습니다. ' + a.key)
        changes.push(a)
      }
      this.log.push(a)
    }
    const values = this.machine.apply(changes)
    changes.forEach(({ id, key }, i) => {
      this.items.get(id)!.values[key] = values[i]
    })
    for (const a of this.items.values()) a.view.step(a.values, 1 / 60, this.show)
    this.tick = next
    this.snapshots.push({ tick: next, id: this.focus, facts: this.items.get(this.focus)!.view.read() })
    if (this.snapshots.length > 360) this.snapshots.shift()
  }
  private transfer(forward: boolean) {
    const source = this.items.get(forward ? 'drop' : 'bench')?.view
    const dest = this.items.get(forward ? 'bench' : 'drop')?.view
    if (source?.send && dest?.receive) {
      const value = source.send()
      if (value) {
        dest.receive(value)
        this.ballOwner = forward ? 'bench' : 'drop'
      }
    }
  }
  refresh() {
    for (const item of this.items.values()) item.view.step(item.values, 0, this.show)
  }
  close() {
    this.machine.close()
    for (const item of this.items.values()) item.view.dispose?.()
  }
}
