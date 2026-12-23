import {
  compileWorlds,
  type WorldHandle,
  type WorldRuntime,
  type WorldSnapshot,
} from 'everlight-engine/worlds'
import { decide, hz, initial, type Decision, type Village } from './settlement'

// A portable numeric component row per resident, stockpile, resource, site and tile.
// The AI is a host input producer. Everything needed to make its next decision
// is reconstructed from the ordinary world snapshot, including reservations.
type Row = Record<string, number>
function rows(v: Village): Row[] {
  return [v.store, ...v.people, ...v.patches, ...v.plots, ...v.traffic]
}
const schema = rows(initial()).map((row, i) => {
  const entity = 'Part' + i
  const fields = Object.keys(row)
  return { entity, event: 'write' + i, fields, row }
})
const project = {
  version: 1,
  definitions: [
    {
      id: 'Settlement',
      clock: { hz, source: 'manual' },
      game: {
        version: 1,
        systems: [],
        entities: schema.map(({ entity, event, fields, row }) => ({
          kind: 'entity',
          id: entity,
          components: fields.map((id) => ({ kind: 'component', id, initial: row[id] })),
          rules: [
            {
              kind: 'when',
              trigger: {
                kind: 'event',
                name: event,
                fields: fields.map((id) => ({
                  kind: 'field',
                  id,
                  input: { kind: 'integer', min: -1, max: Number.MAX_SAFE_INTEGER },
                })),
              },
              effects: fields.map((id) => ({
                kind: 'set',
                target: { kind: 'ref', component: id },
                value: { kind: 'payload', field: id },
              })),
            },
          ],
        })),
      },
    },
  ],
}
let compiled: ReturnType<typeof compileWorlds> | undefined
function runtime() {
  return (compiled ??= compileWorlds(project)).create()
}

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
  live = runtime()
  worlds: Branch[] = []
  saved?: WorldSnapshot
  constructor(public splitTick = 30 * hz) {
    const h = this.live.instantiate('Settlement', 'Original', initial().store.seed)
    this.live.start(h)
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
    const saved = this.live.snapshot(this.worlds[0].handle)
    const next = runtime()
    try {
      const group = Array.from({ length: count }, (_, i) => {
        const handle = next.restore(saved, 'Village' + (i + 1))
        const branch = recover(next, handle)
        branch.choiceKey = control ? 0 : i + 1
        return branch
      })
      this.live.close()
      this.live = next
      this.worlds = group
      this.saved = saved
    } catch (error) {
      next.close()
      throw error
    }
  }
  pause(index: number, on: boolean) {
    const b = this.worlds[index]
    if (b.paused === on) return
    if (on) this.live.pause(b.handle)
    else this.live.resume(b.handle)
    b.paused = on
  }
  release(index: number) {
    const [b] = this.worlds.splice(index, 1)
    this.live.dispose(b.handle)
  }
  read(index: number) {
    return recover(this.live, this.worlds[index].handle).state
  }
  close() {
    this.live.close()
  }
}
