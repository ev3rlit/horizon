import { checkTree, freeze } from '../declarations.js'
import { sub } from '../geometry/affine.js'

type Point = readonly [number, number]
/** One observation in contact lifetime order, with positive Y pointing up. */
export interface Contact {
  readonly id: number
  readonly epoch: number
  readonly atUs: number
  readonly kind: 'touch' | 'pen' | 'mouse'
  readonly phase: 'start' | 'move' | 'end' | 'cancel'
  readonly position: Point
}

export interface GestureRules {
  readonly dragDistance?: number
  readonly swipe?: { readonly distance: number; readonly withinUs: number }
  readonly pair?: boolean
}

export interface GestureEvent {
  readonly kind: 'swipe' | 'drag' | 'pinch' | 'rotation'
  readonly phase: 'start' | 'move' | 'end' | 'cancel'
  readonly atUs: number
  readonly contacts: readonly Pick<Contact, 'id' | 'epoch'>[]
  /** Displacement, scale factor, or accumulated angle in radians. */
  readonly value: Point | number
}
type Track = { first: Contact; position: Point; dragging: boolean; paired: boolean }
type Pair = {
  first: number
  second: number
  distance: number
  angle: number
  rotation: number
  scale: number
}
export interface GestureState {
  readonly atUs: number
  readonly tracks: readonly Track[]
  readonly pair?: Pair
}
const identity = (c: Contact) => ({ id: c.id, epoch: c.epoch })

/** Combine ordered contact paths into gestures. Capture wins over a later swipe. */
export function gestures(rules: GestureRules = {}, initial: GestureState = { atUs: 0, tracks: [] }) {
  checkTree(rules)
  checkTree(initial)
  const { dragDistance, swipe, pair = true } = structuredClone(rules)
  if (
    (dragDistance !== undefined && !(dragDistance > 0)) ||
    (swipe && (!(swipe.distance > 0) || !Number.isSafeInteger(swipe.withinUs) || swipe.withinUs < 0))
  )
    throw new RangeError('device.gesture')
  const tracks = new Map(structuredClone(initial.tracks).map((t) => [t.first.id, t]))
  let active = structuredClone(initial.pair)
  let atUs = initial.atUs
  function push(input: Contact): readonly GestureEvent[] {
    checkTree(input)
    if (
      input.position.length !== 2 ||
      !input.position.every(Number.isFinite) ||
      !Number.isSafeInteger(input.atUs) ||
      input.atUs < atUs ||
      !Number.isSafeInteger(input.id) ||
      !Number.isSafeInteger(input.epoch) ||
      input.epoch < 1
    )
      throw new RangeError('device.contact')
    const e = structuredClone(input)
    const events: GestureEvent[] = []
    const ending = e.phase === 'cancel' || e.phase === 'end'
    let current = tracks.get(e.id)
    if (e.phase === 'start') {
      if (current) throw new RangeError('device.contact')
      current = { first: e, position: e.position, dragging: false, paired: false }
      tracks.set(e.id, current)
    }
    if (!current || current.first.kind !== e.kind || current.first.epoch !== e.epoch) return []
    atUs = e.atUs
    if (e.phase !== 'cancel') current.position = e.position
    if (pair && e.phase === 'start' && e.kind === 'touch' && !active && tracks.size === 2) {
      const first = tracks.values().next().value!
      if (first.first.kind === 'touch' && !first.paired && !first.dragging) {
        active = { first: first.first.id, second: e.id, distance: 0, angle: 0, rotation: 0, scale: 1 }
        first.paired = current.paired = true
      }
    }
    if (active && (active.first === e.id || active.second === e.id)) {
      const a = tracks.get(active.first)!,
        b = tracks.get(active.second)!
      const contacts = [identity(a.first), identity(b.first)]
      const [dx, dy] = sub(b.position, a.position)
      const distance = Math.hypot(dx, dy),
        angle = Math.atan2(dy, dx)
      const anchored = active.distance > 0
      if (distance > 0) {
        if (!anchored) active.distance = distance
        else {
          const delta = angle - active.angle
          active.rotation += Math.atan2(Math.sin(delta), Math.cos(delta))
          active.scale = distance / active.distance
        }
        active.angle = angle
      }
      if ((anchored && ending) || (!ending && distance > 0)) {
        const phase = ending ? e.phase : anchored ? 'move' : 'start'
        events.push(
          { kind: 'pinch', phase, atUs, contacts, value: active.scale },
          { kind: 'rotation', phase, atUs, contacts, value: active.rotation },
        )
      }
      if (ending) active = undefined
    } else if (!current.paired) {
      const [x, y] = sub(current.position, current.first.position),
        value = [x, y] as const
      const distance = Math.hypot(x, y)
      const contacts = [identity(current.first)]
      if (current.dragging) events.push({ kind: 'drag', atUs, contacts, value, phase: e.phase })
      else if (!ending && dragDistance !== undefined && distance >= dragDistance) {
        current.dragging = true
        events.push({ kind: 'drag', phase: 'start', atUs, contacts, value })
      } else if (
        e.phase === 'end' &&
        swipe &&
        distance >= swipe.distance &&
        atUs - current.first.atUs <= swipe.withinUs
      )
        events.push({ kind: 'swipe', phase: 'end', atUs, contacts, value })
    }
    if (ending) tracks.delete(e.id)
    return freeze(events)
  }
  return Object.freeze({
    push,
    snapshot: (): GestureState =>
      freeze(
        structuredClone({
          tracks: Array.from(tracks.values()),
          atUs,
          ...(active ? { pair: active } : {}),
        }),
      ),
  })
}
