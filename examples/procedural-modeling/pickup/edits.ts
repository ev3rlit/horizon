import { History, type Direction } from '../../../packages/editor/src/model/history'
import type { ModelSource } from '../../../packages/engine/src/modeling'
import { defaults, edit, keys, parameters, type Key, type Values } from './parameters'
import { source, values } from './source'

export type Request = { values: Values; preview: boolean; at: number }
export const same = (a: Values, b: Values) => a === b || keys.every((k) => a[k] === b[k])

// Both UIs send real input events to this transaction. We snapshot the
// original modeling.source once on release, never the intermediate meshes.
export class Edits {
  private readonly history = new History<ModelSource>()
  private before?: Values
  private active?: Key
  private p: Values
  constructor(
    private readonly send: (e: Request) => void,
    initial = defaults,
  ) {
    this.p = Object.freeze(parameters.parse(initial))
  }
  get current() {
    return this.p
  }
  get dragging() {
    return !!this.before
  }
  can(direction: Direction) {
    return this.history.peek(direction) !== undefined
  }
  private publish(p: Values, preview: boolean, at: number) {
    this.p = p
    this.send({ values: p, preview, at })
  }
  input(k: Key, n: number, at = performance.now()) {
    if (this.active && this.active !== k) this.finish(at)
    const next = edit(this.p, k, n)
    if (next === this.p) return
    this.active = k
    this.before ??= this.p
    this.publish(next, true, at)
  }
  finish(at = performance.now(), cancel = false) {
    const before = this.before
    if (!before) return false
    this.before = this.active = undefined
    if (!cancel && !same(this.p, before)) this.history.remember(source(before))
    this.publish(cancel ? before : this.p, false, at)
    return true
  }
  cancel() {
    this.finish(performance.now(), true)
  }
  apply(p: Values, at = performance.now()) {
    const next = Object.freeze(parameters.parse(p))
    this.finish(at)
    if (same(this.p, next)) return false
    this.history.remember(source(this.p))
    this.publish(next, false, at)
    return true
  }
  number(k: Key, n: number, at = performance.now()) {
    return this.apply(edit(this.p, k, n), at)
  }
  travel(direction: Direction, at = performance.now()) {
    if (this.dragging) {
      this.cancel()
      return
    }
    const item = this.history.peek(direction)
    if (!item) return
    const next = values(JSON.parse(item))
    this.history.commit(direction, source(this.p))
    this.publish(next, false, at)
  }
}

const slot = 'everlight.pickup.document.1'
type Files = Pick<Storage, 'getItem' | 'setItem'>
export function save(store: Files, p: Values) {
  const content = serialize(p)
  store.setItem(slot, content)
}
export function serialize(p: Values) {
  return JSON.stringify(source(parameters.parse(p)), null, 2)
}
export function parse(text: string) {
  try {
    return values(JSON.parse(text))
  } catch {
    throw Error('TALUS 프로젝트 파일의 형식과 치수를 확인하세요.')
  }
}
export function reopen(store: Files) {
  const text = store.getItem(slot)
  return text === null ? undefined : parse(text)
}
