import {
  clock,
  component,
  entity,
  event,
  integerInput,
  parallel,
  random,
  runtime,
  sequence,
  set,
  snapshot,
  when,
  world,
} from 'everlight-engine'
import { type WorldHandle, type WorldRuntime, type WorldSnapshot } from 'everlight-engine/worlds'
import { decide, hz, initial, type Decision, type Village } from './settlement'

// A portable numeric component row per resident, stockpile, resource, site and tile.
// The AI is a host input producer. Everything needed to make its next decision
// is reconstructed from the ordinary world snapshot, including reservations.
type Row = Record<string, number>
export function rows(v: Village): Row[] {
  return [v.store, ...v.people, ...v.patches, ...v.plots, ...v.traffic]
}
export const schema = rows(initial()).map((row, i) => {
  const entity = 'Part' + i
  const fields = Object.keys(row)
  return { entity, event: 'write' + i, fields, row }
})
export const settlement = world.define(
  'Settlement',
  clock.manual(hz),
  schema.map(({ entity: id, event: name, fields, row }) =>
    entity.define(
      id,
      fields.map((key) => component.define(key, row[key])),
      when(
        event.received(
          name,
          fields.map((key) => event.field(key, integerInput(-1, Number.MAX_SAFE_INTEGER))),
        ),
        fields.map((key) => set(key, event.value(key))),
      ),
    ),
  ),
)
export const original = world.ref('Original')
export const baseline = snapshot.ref('baseline')
export const project = runtime.define(
  settlement,
  world.instance(original.id, settlement.id, random.seed(initial().store.seed), world.running()),
)
let compiled: runtime.Plan | undefined

export type Branch = {
  handle: WorldHandle
  state: Village
  tick: number
  log: Decision[]
  paused: boolean
  choiceKey?: number
}
function recover(live: WorldRuntime, handle: WorldHandle): Branch {
  const state = initial()
  const { values, steps } = live.inspect(handle)
  rows(state).forEach((row, i) => {
    const { fields, entity } = schema[i]
    for (const name of fields) row[name] = values[entity + '.' + name]
  })
  return { handle, state, tick: steps, paused: false, log: [] }
}
function step(live: WorldRuntime, b: Branch) {
  if (b.paused) return
  // Only changed rows become orders. Two ticks can have identical state when
  // everyone is walking: the manual world clock still advances.
  const previous = b.state
  const state = recover(live, b.handle).state
  if (b.choiceKey !== undefined) state.store.key = b.choiceKey
  const events: Decision[] = []
  decide(state, b.tick + 1, events)
  const last = rows(previous)
  rows(state).forEach((row, i) => {
    const spec = schema[i]
    for (const f of spec.fields)
      if (row[f] !== last[i][f]) {
        live.post(b.handle, spec.event, row)
        break
      }
  })
  live.step(b.handle)
  b.choiceKey = undefined
  b.state = state
  b.tick++
  if (b.log.length < 512) b.log.push(...events)
}

export function firstDifference(a: Branch, b: Branch) {
  for (let i = 0; i < Math.min(a.log.length, b.log.length); i++) {
    const x = a.log[i],
      y = b.log[i]
    if (x.who !== y.who || x.tick !== y.tick || x.job !== y.job || x.at !== y.at) return { a: x, b: y }
  }
}
export class Laboratory {
  private readonly session = runtime.run((compiled ??= runtime.compile(project)))
  readonly live = runtime.host(this.session)
  worlds: Branch[] = []
  saved?: WorldSnapshot
  constructor(public splitTick = 30 * hz) {
    const h = runtime.query(this.session, world.inspect(original)).handle
    this.worlds = [recover(this.live, h)]
  }
  get tick() {
    return this.worlds.reduce((n, b) => Math.max(n, b.tick), 0)
  }
  advance(count = 1) {
    for (let i = 0; i < count; i++) {
      for (const b of this.worlds) step(this.live, b)
      if (!this.saved && this.tick >= this.splitTick) this.split()
    }
  }
  split(count = 100, control = false) {
    if (this.saved) throw Error('Already split')
    if (!Number.isInteger(count) || count < 1 || count > 4096)
      throw new RangeError('Expected 1–4096 villages per operation group')
    const copies = Array.from({ length: count }, (_, i) =>
      snapshot.restore(baseline, world.instance('Village' + (i + 1), settlement.id)),
    )
    // Restore identical random streams. The only experimental intervention is
    // the choice key queued by the host for the next decision.
    runtime.execute(
      this.session,
      sequence(snapshot.capture(original, baseline.id), parallel(copies), world.dispose(original)),
    )
    this.saved = runtime.query(this.session, snapshot.read(baseline))
    this.worlds = this.live.list().map((handle, i) => ({
      ...recover(this.live, handle),
      choiceKey: control ? 0 : i + 1,
    }))
  }
  pause(index: number, on: boolean) {
    const b = this.worlds[index]
    if (b.paused === on) return
    const target = world.ref(b.handle.id, b.handle.generation)
    runtime.execute(this.session, on ? world.pause(target) : world.resume(target))
    b.paused = on
  }
  release(index: number) {
    const { handle } = this.worlds[index]
    runtime.execute(this.session, world.dispose(world.ref(handle.id, handle.generation)))
    this.worlds.splice(index, 1)
  }
  read(index: number) {
    return recover(this.live, this.worlds[index].handle).state
  }
  close() {
    runtime.close(this.session)
  }
}
