import type { CombatContext, CombatDirector, Cue, Fighter } from '../battle'
import { angleTo, contact, distance2, nearest, place, type Point } from '../flight'
import { freeze } from './input'
import { type commandLog, protect, tactics } from './orders'
import type { Action, BattleMoment, End, Hazard, Hit, Shape, Sortie } from './types'

export function decideEnd(
  allies: number,
  targets: number,
  frame: number,
  limit: number,
): End | undefined {
  if (!allies) return targets ? 'wipe' : 'mutual'
  if (!targets) return 'won'
  if (frame >= limit) return 'timeout'
}
const live = (f: Fighter) => f.hp > 0
function line(actor: Point, target: Point, spec: Action['shape']): Shape {
  if (!spec || !('length' in spec)) throw Error('encounter.invalid')
  const angle = angleTo(actor, target)
  return {
    kind: 'line',
    width: spec.width,
    from: place(actor, 38),
    to: {
      x: actor.x + Math.cos(angle) * spec.length,
      y: 38,
      z: actor.z + Math.sin(angle) * spec.length,
    },
  }
}
export function inRing(point: Point, shape: Extract<Shape, { kind: 'ring' }>) {
  return distance2(point, shape.center) <= shape.radius ** 2
}
function contacts(team: Fighter[], shape: Shape, target: Fighter) {
  if (shape.kind === 'point') return live(target) ? [target] : []
  if (shape.kind === 'ring') return team.filter((u) => live(u) && inRing(u, shape))
  return team
    .filter(live)
    .map((u) => ({ u, t: contact(shape.from, shape.to, u, u.radius + shape.width, 90) }))
    .filter((p) => Number.isFinite(p.t))
    .sort((a, b) => a.t - b.t || a.u.animal.id - b.u.animal.id)
    .map((p) => p.u)
}

type Cast = Hazard & {
  action: Action
  actor: Fighter
  target: Fighter
  interrupted: number
  independent?: boolean
  dash?: { from: Point; to: Point }
  copy?: boolean
}
type Moment = BattleMoment['kind']
export function directEncounter(
  input: Sortie,
  { fighters, arts, teams, events }: CombatContext,
  orders: ReturnType<typeof commandLog>,
) {
  const units = new Map(fighters.map((f, i) => [f, input.units[i]]))
  const byKey = new Map(fighters.map((f) => [units.get(f)!.key, f]))
  const byActor = new Map(fighters.map((f) => [f.body.actor.id, f]))
  const key = (f: Fighter) => units.get(f)!.key
  const targets = input.goal.kind === 'calm' ? input.goal.targets.map((k) => byKey.get(k)!) : []
  let frame = 0,
    end: End | undefined,
    escape = 0,
    actionIndex = 0
  const moments: BattleMoment[] = []
  const active: Cast[] = []
  const later: Cast[] = []
  const handled = new Set<Cue>()
  function note(
    kind: Moment,
    actor: Fighter,
    castId: string,
    shape: Shape | null,
    targets: Fighter[] = [],
    hits: Hit[] = [],
  ) {
    const data: BattleMoment = {
      frame,
      seq: moments.length,
      kind,
      actor: key(actor),
      castId,
      shape,
      targets: targets.map(key),
      hits,
    }
    moments.push(data)
    return data
  }
  function cue(actor: Fighter, target: Fighter, kind: Cue['kind'], shape: Shape) {
    const element = actor.animal.spell[0].element
    events.push({
      kind,
      source: actor.body.actor.id,
      unit: target.body.actor.id,
      element,
      elements: [element],
      from: shape.kind === 'line' ? shape.from : place(actor),
      to: shape.kind === 'line' ? shape.to : shape.center,
      amount: shape.kind === 'ring' ? shape.radius : kind === 'pulse' ? actor.radius * 1.8 : 0,
    })
  }
  function stamp(c: Cast) {
    note('step', c.actor, c.castId, c.shape)
    cue(c.actor, c.actor, 'pulse', { kind: 'point', center: place(c.actor) })
  }
  function start(c: Cast) {
    freeze(c.shape)
    active.push(c)
    const { actor, target, castId, shape } = c
    note('start', actor, castId, shape, [target])
    if (!c.independent) {
      actor.heading = angleTo(actor, target)
      actor.release = c.release
      arts.begin(actor, c.action.wind)
      if (c.kind === 'line') stamp(c)
    }
  }
  function choose(actor: Fighter, action: Action) {
    let target = nearest(actor, teams.dawn, live)
    if (action.target === 'longest') {
      let best = frame
      for (const u of teams.dawn) {
        const due = Math.max(u.release, u.skillEnd)
        if (live(u) && due > best) {
          best = due
          target = u
        }
      }
    }
    if (!target) return
    const { kind, at, wind } = action
    const shape: Shape =
      kind === 'line'
        ? line(actor, target, action.shape)
        : action.shape && 'radius' in action.shape
          ? { kind: 'ring', center: place(target, 0), radius: action.shape.radius }
          : { kind: 'point', center: place(target) }
    start({
      action,
      actor,
      target,
      castId: action.id,
      kind: kind === 'rush' ? 'dash' : kind,
      at,
      release: at + wind,
      shape,
      interrupted: actor.interrupted,
    })
  }
  function chargeEscorts(c: Cast) {
    for (const dest of c.action.effect.escorts!) {
      const actor = byKey.get(dest.key)!
      const target = nearest(actor, teams.dawn, live)
      if (!live(actor) || !target) continue
      actor.release = actor.skillEnd = actor.channel = 0
      actor.heading = angleTo(actor, target)
      const { x, z } = actor
      start({
        ...c,
        actor,
        target,
        independent: true,
        castId: c.castId + '/' + dest.key,
        shape: line(actor, target, c.action.shape),
        at: frame,
        release: frame + 60,
        dash: { from: { x, z }, to: dest },
      })
    }
  }
  function resolve(c: Cast) {
    const { actor, target, castId, shape, kind, action } = c
    const { effect } = action
    if (!c.independent) actor.release = 0
    actor.lastCast = frame
    actor.stats.activations++
    actor.meters[0].activations++
    note('release', actor, castId, shape, [target])
    if (action.kind === 'rush' && !c.dash) {
      chargeEscorts(c)
      return
    }
    if (kind === 'curse') {
      if (live(target)) {
        arts.curse(actor, target, frame + effect.duration!)
        cue(actor, target, 'link', shape)
        note(
          'hit',
          actor,
          castId,
          shape,
          [target],
          [{ unit: key(target), x: target.x, z: target.z, damage: 0, absorbed: 0 }],
        )
        if (!c.copy && effect.shadow) {
          const shadow = byKey.get(effect.shadow)!
          if (live(shadow))
            start({
              ...c,
              actor: shadow,
              castId: castId + '/copy',
              copy: true,
              independent: true,
              at: frame,
              release: frame + 90,
            })
        }
      }
      return
    }
    if (kind === 'line' && effect.echo) {
      const at = frame + effect.echo.after
      if (at + effect.echo.wind <= input.limit)
        later.push({
          ...c,
          at,
          castId: castId + '/echo',
          kind: 'echo',
          independent: true,
          release: at + effect.echo.wind,
        })
    }
    cue(actor, target, shape.kind === 'line' ? 'beam' : kind === 'ring' ? 'burst' : 'link', shape)
    const hit = contacts(teams.dawn, shape, target)
    const hits: Hit[] = []
    for (const v of hit) {
      const eventStart = events.length
      const before = v.blocked
      const { x, z } = v
      const damage = arts.deal(
        actor,
        v,
        kind === 'echo' ? effect.echo!.damage : effect.damage,
        actor.meters[0],
        true,
      )
      if (kind === 'echo' && live(v)) arts.hush(v, actor)
      hits.push({ unit: key(v), x, z, absorbed: v.blocked - before, damage })
      for (let i = eventStart; i < events.length; i++)
        if (events[i].unit === v.body.actor.id) handled.add(events[i])
    }
    if (hits.length) note('hit', actor, castId, shape, hit, hits)
  }
  function cancelInvalid() {
    for (const c of [...active]) {
      if (
        !live(c.actor) ||
        (!c.independent && (c.actor.release !== c.release || c.actor.started !== c.at))
      ) {
        active.splice(active.indexOf(c), 1)
        if (live(c.actor) && c.actor.interrupted > c.interrupted) {
          const owner = byActor.get(c.actor.interruptedBy)
          const stopped = note('interrupt', c.actor, c.castId, c.shape, [c.target])
          if (owner) stopped.by = key(owner)
        }
      }
    }
  }
  function finish(result: End) {
    if (end) return
    end = result
    const shadow = byKey.get('foe/shadow')
    if (shadow && result === 'won') {
      shadow.hp = 0
      shadow.body.life(0)
      shadow.fallen = frame
    }
    note('goal', teams.dawn[0], input.encounter, null, targets.filter(live))
  }
  function collect() {
    for (const event of events) {
      const actor = byActor.get(event.source)!,
        v = byActor.get(event.unit)!
      if (event.kind === 'fall') note('fall', actor, '', null, [v])
      else if (!handled.has(event) && (event.kind === 'hit' || event.ward === 'absorb')) {
        const absorbed = event.ward === 'absorb' ? event.amount : 0
        const damage = event.kind === 'hit' ? event.amount : 0
        note(
          'hit',
          actor,
          '',
          null,
          [v],
          [{ unit: key(v), x: event.to.x, z: event.to.z, absorbed, damage }],
        )
      }
    }
    cancelInvalid()
    if (input.goal.kind === 'practice') {
      if (frame >= input.limit) finish('practice')
    } else {
      const decision = decideEnd(
        teams.dawn.filter(live).length,
        targets.filter(live).length,
        frame,
        input.limit,
      )
      if (decision) finish(decision)
    }
  }
  let protection: ReturnType<typeof protect>[] = []
  let expires = 0
  function command() {
    const order = orders.consume(frame)
    if (!order) return
    const allies = teams.dawn.filter(live)
    const actor = allies[0]
    if (!actor) return
    const castId = 'order/' + frame
    if (order.tactic === 'guard') {
      expires = frame + tactics.duration
      protection = allies.map((u) => {
        const shield = protect(u)
        const element = u.animal.spell[0].element
        events.push({
          kind: 'ward',
          ward: 'apply',
          amount: shield.amount,
          source: actor.body.actor.id,
          unit: u.body.actor.id,
          from: place(actor),
          to: place(u),
          elements: [element],
          element,
        })
        return shield
      })
      note('order', actor, castId, null, allies).tactic = order.tactic
      return
    }
    const target = (targets.length ? targets : teams.dusk)
      .filter(live)
      .sort((a, b) => a.hp - b.hp || a.animal.id - b.animal.id)[0]
    if (!target) return
    const { x, z, blocked } = target
    const shape: Shape = { kind: 'line', from: place(actor), to: place(target), width: 6 }
    cue(actor, target, 'beam', shape)
    const damage = arts.deal(actor, target, tactics.strike, actor.meters[0], true)
    note(
      'order',
      actor,
      castId,
      shape,
      [target],
      [{ unit: key(target), x, z, absorbed: target.blocked - blocked, damage }],
    ).tactic = order.tactic
  }
  const controls: CombatDirector = {
    begin(now) {
      frame = now
      handled.clear()
      if (frame === expires) {
        for (const shield of protection) shield.expire()
        protection = []
      }
    },
    command(u) {
      const unit = units.get(u)!
      const dash = active.find((c) => c.actor === u && c.dash)
      if (dash?.dash) {
        const { from, to } = dash.dash
        const ratio = (frame - dash.at) / (dash.release - dash.at)
        u.x = from.x + (to.x - from.x) * ratio
        u.z = from.z + (to.z - from.z) * ratio
        return true
      }
      if (unit.behavior === 'auto') return false
      if (unit.behavior === 'target') {
        if (input.layout === 'miss' && escape) {
          u.z += Math.sign(escape) * Math.min(5, Math.abs(escape))
          escape -= Math.sign(escape) * Math.min(5, Math.abs(escape))
        }
        return true
      }
      while (actionIndex < input.actions.length && input.actions[actionIndex].at <= frame) {
        const action = input.actions[actionIndex++]
        const actor = byKey.get(action.actor)!
        if (live(actor) && actor.silence <= frame) choose(actor, action)
      }
      while (later.length && later[0].at <= frame) start(later.shift()!)
      return true
    },
    steer(u) {
      if (u.side !== 'dawn') return
      for (const { shape } of active)
        if (shape.kind === 'ring' && inRing(u, shape)) {
          const length = Math.sqrt(distance2(u, shape.center))
          return length
            ? { x: (u.x - shape.center.x) / length, z: (u.z - shape.center.z) / length }
            : { x: 0, z: u.z <= 0 ? 1 : -1 }
        }
    },
    resolve() {
      command()
      cancelInvalid()
      for (const cast of [...active]) {
        if (cast.kind === 'line' && cast.at + 12 === frame) stamp(cast)
        if (cast.release === frame) {
          active.splice(active.indexOf(cast), 1)
          resolve(cast)
        }
      }
    },
    emitted(u, node) {
      const m = note('cast', u, key(u) + '/' + u.lastCast, null)
      m.element = node.elements[0]
      m.node = node.id
      if (input.layout === 'miss' && node.id === 0) escape = teams.dusk[0].z <= 0 ? 144 : -144
    },
    finish() {
      collect()
      if (end) return end === 'won' ? 'dawn' : end === 'mutual' || end === 'practice' ? 'draw' : 'dusk'
    },
  }
  return {
    controls,
    moments,
    result: () => end,
    retreat: () => finish(input.purpose === 'practice' ? 'practice' : 'retreat'),
    hazards: (): Hazard[] =>
      active.map(({ at, release, shape, castId, kind }) => ({ at, release, shape, castId, kind })),
    key,
    actorKey: (actorId: number) => key(byActor.get(actorId)!),
  }
}
