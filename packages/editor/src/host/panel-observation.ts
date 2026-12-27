import type { Draft, NumberField, Plan, Player, Read, Sample } from '../panels'
import {
  dependency,
  readOrder,
  unavailable,
  type PanelSource,
  type PanelAccess,
  type Samples,
} from './panel-source'

export type PanelCounters = {
  reads: Record<string, number>
  publications: number
  requests: number
  applied: number
  discarded: number
}

const numeric = (text: string, field: NumberField) => {
  if (!/^[+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(text.trim())) return '숫자를 입력하세요'
  const n = Number(text)
  return !Number.isFinite(n) || n < field.min || n > field.max ? field.min + ' – ' + field.max : ''
}

/** Values here belong to exactly one mount and access epoch. */
export class Observations {
  private readonly order
  private stamp?: string
  private playerStamp?: string
  private guard?: string
  private ids = new Map<string, string>()
  private next = 0
  private raw = new Map<string, string>()
  private draftRevision?: number
  private values: Samples = Object.create(null)
  private rows = new Map<string, string>()
  revision = 0
  constructor(
    readonly plan: Plan,
    readonly source: PanelSource,
    readonly access: PanelAccess,
    private prefix: string,
    private counters: PanelCounters,
  ) {
    this.order = readOrder(plan.reads)
  }
  capture(refresh = false) {
    const start = this.source.stamp()
    const guard = this.source.guard()
    if (!refresh && start === this.stamp && guard === this.guard) return true
    const ps = this.source.playersStamp?.() ?? start
    const values: Samples = Object.create(null)
    const ids = new Map<string, string>()
    const rows = new Map<string, string>()
    for (const name of this.order) {
      const read = this.plan.reads[name]
      const dep = dependency(read)
      if (!this.access.read(read)) {
        values[name] = unavailable
        continue
      }
      if (dep && !values[dep].ready) {
        values[name] = values[dep]
        continue
      }
      if (
        read.op === 'play.instances' &&
        !refresh &&
        ps === this.playerStamp &&
        this.values[name]?.ready
      ) {
        values[name] = this.values[name]
        for (const [internal, id] of this.ids) ids.set(internal, id)
        for (const [id, internal] of this.rows) rows.set(id, internal)
        continue
      }
      this.counters.reads[name] = (this.counters.reads[name] ?? 0) + 1
      const sample = this.source.read(read, this.plan.reads, values)
      if (!sample.ready) {
        values[name] = { state: sample.state, ready: false }
      } else if (read.op === 'play.instances') {
        const players = (sample.value as Player[])
          .filter((p) => this.access.read(read, p.key))
          .map((p) => {
            const key = ids.get(p.key) ?? this.ids.get(p.key) ?? this.prefix + '-' + ++this.next
            ids.set(p.key, key)
            const canRestart =
              this.plan.restartLatest?.instances === name &&
              p.canRestart &&
              this.access.write('restartLatest', p.key)
            if (canRestart) rows.set(key, p.key)
            return { ...p, key, canRestart }
          })
        values[name] = { state: 'ready', ready: true, value: players }
      } else values[name] = sample
    }
    if (start !== this.source.stamp() || guard !== this.source.guard()) {
      this.counters.discarded++
      return false
    }
    if (guard !== this.guard) this.revision++
    this.guard = guard
    this.playerStamp = ps
    this.stamp = start
    this.ids = ids
    this.rows = rows
    this.values = values
    return true
  }
  current() {
    return this.guard === this.source.guard()
  }
  focus() {
    const spec = this.plan.focus
    if (!spec) return
    const feature = this.values[spec.feature] as Sample<string>
    const view = this.values[spec.view] as Sample<string>
    if (feature?.ready && view?.ready && this.access.write('focus', view.value))
      return { feature: feature.value, view: view.value }
  }
  resolve(key: string) {
    const id = this.rows.get(key)
    if (id && this.access.write('restartLatest', id)) return id
  }
  draft() {
    const fields: Draft['fields'] = Object.create(null)
    const changes: { read: Read; value: number }[] = []
    const conflict = this.draftRevision !== undefined && this.revision !== this.draftRevision
    let valid = !conflict
    for (const name of this.plan.edit?.fields ?? []) {
      const sample = this.values[name] as Sample<NumberField>
      const read = this.plan.reads[name]
      const allowed = sample?.ready && this.access.write('apply', read)
      const raw = this.raw.get(name) ?? (allowed ? String(sample.value.current) : '')
      const error = allowed && !conflict && this.raw.has(name) ? numeric(raw, sample.value) : ''
      if (this.raw.has(name)) {
        if (!allowed || error) valid = false
        else if (!conflict && Number(raw) !== sample.value.current)
          changes.push({ read, value: Number(raw) })
      }
      fields[name] = { raw, error, canEdit: allowed && !conflict }
    }
    return {
      draft: { fields, dirty: this.raw.size > 0, valid, conflict },
      changes: valid ? changes : [],
    }
  }
  edit(field: string, raw: string) {
    if (raw.length > 2048 || !this.draft().draft.fields[field]?.canEdit) return false
    this.draftRevision ??= this.revision
    this.raw.set(field, raw)
    return true
  }
  cancel() {
    this.raw.clear()
    this.draftRevision = undefined
  }
  clear() {
    this.cancel()
    this.values = Object.create(null)
    this.ids.clear()
    this.rows.clear()
    this.stamp = this.guard = this.playerStamp = undefined
  }
  inputs(busy: boolean) {
    const { draft, changes } = this.draft()
    if (busy) for (const value of Object.values(draft.fields)) value.canEdit = false
    return {
      ...this.values,
      ...(this.plan.edit && { draft }),
      canApply: !busy && changes.length > 0,
      canFocus: !busy && !!this.focus(),
    }
  }
}
