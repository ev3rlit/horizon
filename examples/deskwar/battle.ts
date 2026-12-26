/** Deterministic 20 Hz command host. GAS owns stats, tags, costs and timers. @module */
import {
  accept,
  activate,
  openDesk,
  roster,
  stats,
  tagged,
  type Actor,
  type Kind,
  type Troop,
} from './arsenal'
import { clear, distance, floor, pads, point, spill, waypoint, type Point } from './board'

export const limit = 18
export type Side = 0 | 1
type Order = { type: 'move' | 'gather'; at: Point } | { type: 'attack'; target: Unit }
export type Unit = Point & {
  id: number
  side: Side
  kind: Kind
  actor: Actor
  angle: number
  order?: Order
}
export type Impact = { id: number; from: Point; to: Point; time: number; kind: Kind; side: Side }
export const alive = (u: Unit) => u.actor.read('Health') > 0
const dir = (s: Side) => (s === 0 ? 1 : -1)
const nearest = (u: Point, list: Unit[], radius: number) => {
  let best: Unit | undefined
  for (const v of list) {
    const d = distance(u, v)
    if (d <= radius && alive(v)) {
      best = v
      radius = d
    }
  }
  return best
}
export function battle() {
  const { run, bases, recruit } = openDesk()
  const units: Unit[] = [],
    impacts: Impact[] = []
  let number = 0,
    tick = 0,
    winner: Side | undefined
  const count = (s: Side) => units.filter((u) => u.side === s && u.kind !== 'HQ').length
  function add(side: Side, kind: Kind, at: Point) {
    const actor = kind === 'HQ' ? bases[side] : recruit(kind)
    const u: Unit = { ...floor(at), side, kind, id: ++number, actor, angle: side ? Math.PI : 0 }
    units.push(u)
    return u
  }
  const hq = [add(0, 'HQ', point(-11, 1)), add(1, 'HQ', point(11, -1))]
  for (const side of [0, 1] as const) {
    const m = dir(side)
    const layout: Record<Troop, Point> = {
      Stapler: point(-8.9, 0.1),
      Eraser: point(-6.6, 1.4),
      Pencil: point(-6.5, -1.4),
      Binder: point(-8.8, 2.25),
      Scissors: point(-7.1, 3.95),
      Clip: point(-9.25, -2.6),
    }
    for (const k of roster) {
      const { x, z } = layout[k],
        u = add(side, k, point(m * x, m * z))
      if (k === 'Clip' && side) u.order = { type: 'gather', at: pads[2] }
    }
  }
  function produce(side: Side, kind: Troop) {
    return winner === undefined && count(side) < limit && activate(bases[side], 'Make.' + kind)
  }
  function command(selected: Unit[], at: Point, target?: Unit) {
    if (winner !== undefined) return
    const pad = pads.find((p) => distance(p, at) < 1.32)
    const cols = Math.ceil(Math.sqrt(selected.length))
    selected.forEach((u, i) => {
      if (u.side || u.kind === 'HQ' || !units.includes(u)) return
      const dx =
        ((i % cols) - (Math.min(cols, selected.length - Math.floor(i / cols) * cols) - 1) / 2) * 1.65
      const dz = (Math.floor(i / cols) - (Math.ceil(selected.length / cols) - 1) / 2) * 1.55
      if (target?.side === 1 && units.includes(target)) u.order = { type: 'attack', target }
      else if (pad && u.kind === 'Clip') u.order = { type: 'gather', at: pad }
      else u.order = { type: 'move', at: floor(point(at.x + dx, at.z + dz)) }
    })
  }
  function march(u: Unit, to: Point, speed: number) {
    if (tagged(u.actor, 'State.Bound')) return
    const next = waypoint(u, to),
      d = distance(u, next)
    if (!d) return
    u.angle = Math.atan2(u.z - next.z, next.x - u.x)
    const fraction = Math.min(1, speed / 20 / d)
    u.x += (next.x - u.x) * fraction
    u.z += (next.z - u.z) * fraction
  }
  function fight(u: Unit, v: Unit) {
    const k = u.kind,
      a = u.actor,
      s = stats[k],
      d = distance(u, v)
    if (d > s.range + (v.kind === 'HQ' ? 0.9 : 0) || !clear(u, v)) {
      if (k === 'Pencil' && d < 5 && !tagged(a, 'Busy.Sprint')) activate(a, 'Charge')
      march(u, v, s.speed * (tagged(a, 'State.Dash') ? 3 : 1))
      return
    }
    u.angle = Math.atan2(u.z - v.z, v.x - u.x)
    if (tagged(a, 'Busy.Swing') || tagged(a, 'State.Refill') || tagged(a, 'State.Bound')) return
    if (!activate(a, 'Attack.' + k, v.actor)) return
    if (
      tagged(a, 'State.Wet') &&
      tagged(v.actor, 'Body.Paper') &&
      !tagged(v.actor, 'State.Wet') &&
      k !== 'Stapler'
    )
      accept(v.actor.apply('Soak'))
    impacts.push({
      id: u.id,
      from: point(u.x, u.z),
      to: point(v.x, v.z),
      time: tick,
      kind: k,
      side: u.side,
    })
    if (s.load && a.read('Load') === 0) accept(a.send({ tag: 'Action.Empty' }))
  }
  function act(u: Unit) {
    const { kind: k, actor: a, side } = u
    if (k === 'HQ' || !alive(u)) return
    const s = stats[k]
    if (distance(u, spill) < 1.38 && !tagged(a, 'State.Wet')) accept(a.apply('Soak'))
    if (k === 'Scissors' && !tagged(a, 'Busy.Snip')) {
      const bound = units.find(
        (v) => v.side === side && distance(u, v) < 2.5 && tagged(v.actor, 'State.Bound'),
      )
      if (bound) activate(a, 'Cut', bound.actor)
    }
    const o = u.order
    if (k === 'Clip') {
      const grant = a.readGrants({ definition: 'Gather' })[0]
      const harvesting = o?.type === 'gather' && distance(u, o.at) < 1.27
      if (grant && !harvesting) accept(a.revoke(grant))
      if (harvesting) {
        if (!grant) accept(a.grant('Gather'))
        if (!tagged(a, 'Busy.Sorting')) activate(a, 'Gather', bases[side])
        return
      }
    }
    if (o?.type === 'attack') {
      if (units.includes(o.target) && alive(o.target)) {
        fight(u, o.target)
        return
      }
      u.order = undefined
    } else if (o) {
      if (distance(u, o.at) > 0.1) {
        march(u, o.at, s.speed)
        return
      }
      u.order = undefined
    }
    const enemy = nearest(
      u,
      units.filter((v) => v.side !== side),
      Math.max(4.3, s.range),
    )
    if (enemy) fight(u, enemy)
    else if (side && tick > 360) fight(u, hq[0])
  }
  function step() {
    if (winner !== undefined) return
    run.advanceTo(++tick / 20)
    while (impacts.length && tick - impacts[0].time > 7) impacts.shift()
    if (tick % 260 === 0) {
      const next: Troop[] = ['Eraser', 'Stapler', 'Pencil', 'Scissors', 'Binder']
      produce(
        1,
        units.some((u) => u.side && u.kind === 'Clip') ? next[(tick / 260 - 1) % next.length] : 'Clip',
      )
    }
    for (const side of [0, 1] as const)
      for (const k of roster)
        if (bases[side].read('Ready.' + k) > 0) {
          accept(bases[side].apply('Launch.' + k))
          const unit = add(side, k, point(-10 * dir(side), -1.25 * dir(side)))
          if (side && k === 'Clip') unit.order = { type: 'gather', at: pads[2] }
        }
    // Alternate initiative, including simultaneous arrivals at the two HQs.
    for (const u of tick % 2 ? units : [...units].reverse()) {
      act(u)
      if (!alive(hq[0]) || !alive(hq[1])) {
        winner = alive(hq[0]) ? 0 : 1
        return
      }
    }
    for (const u of [...units])
      if (!alive(u)) {
        units.splice(units.indexOf(u), 1)
        accept(u.actor.dispose())
      }
    for (const u of units)
      for (const v of units) {
        if (u === v || u.kind === 'HQ') continue
        const d = distance(u, v),
          gap = v.kind === 'HQ' ? 1.65 : 1.04
        if (d >= gap || tagged(u.actor, 'State.Bound')) continue
        const t = d ? Math.atan2(u.z - v.z, u.x - v.x) : u.id
        const push = (gap - d) * 0.28
        Object.assign(u, floor(point(u.x + push * Math.cos(t), u.z + push * Math.sin(t))))
      }
  }
  return {
    units,
    bases,
    hq,
    impacts,
    count,
    produce,
    command,
    step,
    get tick() {
      return tick
    },
    get winner() {
      return winner
    },
    dispose: () => run.dispose(),
  }
}
export type Battle = ReturnType<typeof battle>
