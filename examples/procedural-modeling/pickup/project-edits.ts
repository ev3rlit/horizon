import { packModelProject, projectDigest } from '../../../packages/engine/src/modeling/project-source'
import type { Direction } from '../../../packages/editor/src/model/history'
import { keys, read, type Key, type Values } from './parameters'
import type { projectTruck } from './declarative'
import type { Request } from './edits'

export const slot = 'everlight.pickup.project.1'
export type Vehicle = ReturnType<typeof projectTruck>
export const same = (a: Values, b: Values) => a === b || keys.every((k) => a[k] === b[k])

/** Queue only drag inputs. The document owns detailed candidates and the history cursor.
 * A failed edit must leave UI fields, export and the saved snapshot on the same value. */
export class ProjectEdits {
  private before?: Values
  private active?: Key
  private p: Values
  constructor(
    private vehicle: Vehicle,
    private send: (e: Request) => void,
    private report: (msg: string) => void,
  ) {
    this.p = this.state.values as Values
  }
  get model() {
    return this.vehicle
  }
  get state() {
    return this.vehicle.document.read()
  }
  get plan() {
    return this.state.plan
  }
  get current() {
    return this.p
  }
  get dragging() {
    return !!this.before
  }
  get defaults() {
    return this.plan.defaults as Values
  }
  get order() {
    return [...keys].sort(
      (a, b) =>
        (this.plan.controls[a].order ?? 0) - (this.plan.controls[b].order ?? 0) || a.localeCompare(b),
    )
  }
  get presets() {
    return Object.values(this.plan.presets).map((preset) => ({
      name: preset.label,
      values: { ...this.defaults, ...preset.values } as Values,
    }))
  }
  control(name: Key) {
    const c = this.plan.controls[name]
    return {
      ...c,
      ...this.plan.bounds(this.p, name),
      initial: c.default,
      unit: c.type === 'angle.deg' ? '°' : (c.type.split('.')[1] ?? ''),
    }
  }
  can(direction: Direction) {
    return direction === 'undo' ? this.state.canUndo : this.state.canRedo
  }
  private notify(preview: boolean, at: number) {
    this.send({ values: this.p, preview, at })
  }
  input(k: Key, n: number, at = performance.now()) {
    if (!Number.isFinite(n)) return
    if (this.active && this.active !== k) this.finish(at)
    const { min, max, step } = this.control(k)
    const value = Math.max(min, Math.min(max, min + Math.round((n - min) / step) * step))
    if (this.p[k] === value) return
    this.before ??= this.p
    this.active = k
    this.p = Object.freeze({ ...this.p, [k]: value })
    this.notify(true, at)
  }
  private accept(p: Values, at: number) {
    try {
      this.model.evaluate(p, false)
      this.p = this.state.values as Values
      this.notify(false, at)
      return true
    } catch {
      this.reject('치수를 적용할 수 없습니다. 허용 범위와 간격을 확인하세요.')
      return false
    }
  }
  reject(message: string) {
    this.model.document.cancel()
    this.before = this.active = undefined
    this.p = this.state.values as Values
    this.notify(false, performance.now())
    this.report(message)
  }
  finish(at = performance.now(), cancel = false) {
    const before = this.before
    if (!before) return false
    this.before = this.active = undefined
    if (cancel || same(this.p, before)) {
      this.model.document.cancel()
      this.p = before
      this.notify(false, at)
      return true
    }
    return this.accept(this.p, at)
  }
  cancel() {
    this.finish(performance.now(), true)
  }
  apply(next: Values, at = performance.now()) {
    this.finish(at)
    return !same(this.p, next) && this.accept(next, at)
  }
  number(k: Key, n: number, at = performance.now()) {
    return this.apply({ ...this.p, [k]: n }, at)
  }
  restore(k: Key) {
    const { initial, min, max } = this.control(k)
    this.number(k, Math.max(min, Math.min(max, initial)))
  }
  travel(direction: Direction, at = performance.now()) {
    if (this.dragging) return this.cancel()
    if (!this.can(direction)) return
    const result = this.model.document[direction](this.state.revision)
    if (!result.ok) return this.report('이전 편집을 복원하지 못했습니다.')
    this.p = this.state.values as Values
    this.notify(false, at)
  }
  replace(vehicle: Vehicle) {
    const old = this.vehicle
    this.vehicle = vehicle
    this.before = this.active = undefined
    this.p = this.state.values as Values
    this.notify(false, performance.now())
    old.dispose()
  }
  async changeModule(path: string, text: string, revision: number) {
    const { source, scope, file } = this.state
    if (path === source.entry || !Object.hasOwn(source.modules, path))
      throw Error('부품 모듈을 선택하세요.')
    const root = source.files.find((f) => f.path === source.entry)!
    const { start, end } = read(source.span(source.entry, ['lock', 'modules', path]))
    // Preserve comments and the existing YAML or JSON quoting style.
    const slot = root.text.slice(start.offset, end.offset)
    const beforeDigest = source.digests[path]
    if (!slot.includes(beforeDigest)) throw Error('원본 잠금표를 확인하세요.')
    const next =
      root.text.slice(0, start.offset) +
      slot.replace(beforeDigest, projectDigest(text)) +
      root.text.slice(end.offset)
    const doc = this.model.document
    const job = read(
      await doc.stageSource({
        scope,
        revision,
        ...(file && { expectedFileRevision: file.revision }),
        changes: [
          { path, beforeDigest, text },
          { path: source.entry, beforeDigest: source.digests[source.entry], text: next },
        ],
      }),
    )
    read(job.complete())
    this.p = this.state.values as Values
    this.notify(false, performance.now())
  }
  serialize() {
    if (this.dragging && !this.finish()) throw Error('편집이 확정되지 않았습니다.')
    return read(packModelProject(this.state.source))
  }
}
