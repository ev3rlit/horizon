import type { UIItem } from './frame.js'
import type { UIOptions } from './dom.js'
import type { DisplayRecord, Pixel, Ray } from './spatial.js'
type Pick = Readonly<{
  point: Pixel
  item: UIItem
  confirm: (visible: boolean, authorize: (item: UIItem) => boolean) => boolean
}>
type View = Readonly<{
  displayed: DisplayRecord | undefined
  pick: (pointer: number, record: DisplayRecord, ray: Ray) => Pick | undefined
  cancel: (pointer: number) => void
}>

/** Route a button or scalar control on a presented world panel. Forward every binding revocation to invalidate(). */
export function worldInput(view: View, options: UIOptions) {
  const held = new Map<number, { item: UIItem; record: DisplayRecord }>()
  let epoch = 0
  function invalidate(pointer?: number) {
    epoch++
    if (pointer === undefined) {
      for (const id of held.keys()) view.cancel(id)
      held.clear()
    } else {
      held.delete(pointer)
      view.cancel(pointer)
    }
  }
  function dispatch(
    id: number,
    phase: 'down' | 'move' | 'up',
    record: DisplayRecord,
    ray: Ray,
    visible: boolean,
  ) {
    const previous = held.get(id)
    if (phase === 'down' ? previous : !previous) return false
    if (phase === 'up') held.delete(id)
    const revision = epoch
    const hit = view.pick(id, record, ray)
    if (
      !hit ||
      !hit.confirm(visible, (item) => options.authorize?.(item) ?? true) ||
      revision !== epoch ||
      view.displayed !== record
    ) {
      invalidate(id)
      return false
    }
    const { item, point } = hit
    if (
      previous &&
      (previous.record.generation !== record.generation ||
        previous.record.run !== record.run ||
        previous.record.view !== record.view ||
        previous.item.key !== item.key ||
        previous.item.generation !== item.generation ||
        previous.item.action !== item.action ||
        previous.item.modal !== item.modal ||
        previous.item.role !== item.role ||
        previous.item.min !== item.min ||
        previous.item.max !== item.max ||
        previous.item.step !== item.step ||
        (previous.item.value !== item.value && item.role !== 'slider'))
    ) {
      invalidate(id)
      return false
    }
    if (phase === 'down') held.set(id, { item, record })
    if (item.role === 'slider') {
      const input = previous?.item ?? item
      const min = input.min ?? 0,
        max = input.max ?? 100,
        step = input.step ?? 1
      if (!(min <= max) || !Number.isFinite(max - min) || !Number.isFinite(step) || step <= 0) {
        invalidate(id)
        return false
      }
      const ratio = (point.x - input.x) / input.width
      const amount = (options.dir === 'rtl' ? 1 - ratio : ratio) * (max - min)
      const value = Math.min(max, Math.max(min, min + step * Math.round(amount / step)))
      options.onEvent?.(item.action!, {
        key: item.key,
        kind: phase === 'up' ? 'commit' : 'preview',
        value,
      })
    } else if (phase === 'up')
      options.onEvent?.(item.action!, { key: item.key, kind: 'activate', value: item.value })
    return true
  }
  return { dispatch, invalidate }
}
