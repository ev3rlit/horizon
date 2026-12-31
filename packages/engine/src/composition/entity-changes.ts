import * as z from 'zod'
import { checkTree, sameData } from '../declarations.js'
import { createSource, type RowEdit } from './change-set.js'
import { columnOf } from './model.js'
import { id, referenceSchema } from './schema.js'
import type { Simulation } from './simulation.js'
import type { StructuralChange } from './structure.js'

const columns = z.record(id, referenceSchema.omit({ entity: true }))
export type Projection = z.infer<typeof columns>

export function projectColumns(owner: Simulation | (() => Simulation), projection: Projection) {
  checkTree(projection)
  const fields = Object.entries(columns.parse(projection))
  if (fields.some(([key]) => key === 'id' || key === 'relations')) throw Error('Reserved query column')
  function read(id: string) {
    const run = typeof owner === 'function' ? owner() : owner
    const descriptions = run.fields(id)
    return Object.fromEntries(
      fields.map(([key, ref]) => {
        const value = run.value({ ...ref, entity: id })
        if (value === undefined) throw Error('Missing field ' + key)
        const schema = descriptions.find(
          (f) => f.ref.component === ref.component && sameData(f.ref.path ?? [], ref.path ?? []),
        )?.schema
        return [
          key,
          schema && 'unit' in schema && schema.unit
            ? { kind: 'quantity', unit: schema.unit, value }
            : value,
        ]
      }),
    )
  }
  return { read, fields }
}

type Tracker = {
  columns: Set<string>
  dispose(): void
  prepare(
    ids: Set<string>,
    spawned?: Set<string>,
  ): ReturnType<ReturnType<typeof createSource>['prepare']>
}

export class EntityChanges {
  constructor(
    private owner: Simulation,
    private readonly member: (owner: Simulation, key: string) => boolean,
  ) {}
  move(owner: Simulation) {
    this.owner = owner
  }
  private readonly trackers = new Set<Tracker>()
  private structural?: Set<string>
  private spawned?: Set<string>
  get active() {
    return this.trackers.size > 0
  }
  observes(name: string) {
    if (!this.active) return false
    const column = name.slice(name.indexOf('.') + 1)
    for (const tracker of this.trackers) if (tracker.columns.has(column)) return true
    return false
  }
  get pending() {
    return !!this.structural?.size
  }
  track(projection: Projection, visible: (id: string) => boolean) {
    const { read, fields } = projectColumns(() => this.owner, projection)
    if (!fields.length) throw Error('Expected projected columns')
    const required = [...new Set(fields.map(([, ref]) => ref.component))]
    const initial = this.owner
      .query(...required)
      .filter(visible)
      .map((id) => ({ id, ...read(id) }))
    const { source, prepare } = createSource(initial, 'id', () => this.trackers.delete(tracker))
    const tracker: Tracker = {
      columns: new Set(fields.map(([, ref]) => columnOf(ref))),
      dispose: source.dispose,
      prepare: (ids, spawned) => {
        const edits: RowEdit[] = []
        for (const id of ids) {
          const current = source.get(id)
          const eligible = required.every((k) => this.member(this.owner, id + '.' + k)) && visible(id)
          if (current && (!eligible || spawned?.has(id))) edits.push({ remove: id })
          if (eligible)
            edits.push(
              current && !spawned?.has(id) ? { id, patch: read(id) } : { insert: { id, ...read(id) } },
            )
        }
        return prepare(edits)
      },
    }
    this.trackers.add(tracker)
    return source
  }
  edit(batch: readonly StructuralChange[], spawned: Set<string>, despawned: Set<string>) {
    if (!this.active) return
    this.spawned = spawned
    this.structural = new Set([...despawned, ...spawned])
    for (const op of batch) {
      if (op.kind === 'store') this.structural.add(op.target.entity)
      if (op.kind === 'attach' || op.kind === 'detach') this.structural.add(op.id)
    }
  }
  install(
    previous: Map<number, number>,
    names: readonly string[],
    values: ArrayLike<number>,
    failed: (e: unknown) => void,
  ) {
    const prepared: ReturnType<Tracker['prepare']>[] = []
    for (const tracker of this.trackers) {
      const ids = new Set(this.structural)
      for (const [slot, before] of previous) {
        if (before === values[slot]) continue
        const key = names[slot],
          split = key.indexOf('.')
        if (tracker.columns.has(key.slice(split + 1))) ids.add(key.slice(0, split))
      }
      if (!ids.size) continue
      try {
        prepared.push(tracker.prepare(ids, this.spawned))
      } catch (error) {
        // The world is committed. A failed projection must not serve stale data.
        tracker.dispose()
        failed(error)
      }
    }
    this.reset()
    for (const p of prepared) p.install()
    return () => {
      for (const p of prepared)
        try {
          p.notify()
        } catch (error) {
          failed(error)
        }
    }
  }
  reset() {
    this.structural = undefined
    this.spawned = undefined
  }
  close() {
    for (const tracker of this.trackers) tracker.dispose()
    this.reset()
  }
}
