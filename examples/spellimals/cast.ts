import * as T from 'three'
import { chargeRatio, type Combat as Battle, type Cue, type Fighter, type Missile } from './battle'
import { bends, panes, strokes, tau, type Brushes } from './energy'
import { clamp, type Position } from './flight'
import type { Habitat } from './habitats'
import { colors, palette, position, scale, sizeFor, team, type Troupe } from './herd'
import { plan, type Observation, type VisualPlan } from './presentation'
import { leave, react, settle, tread, wake, type Reaction, type Trace } from './reactions'
import { species } from './species'
import { kindOf } from './herd'
import type { Element } from './spell'

// The animals stay calm; everything loud happens here. Each energy is a
// physical event: a beam, a discharge, a pressure front, heat, frost, a lens.
// No symbols are drawn on the ground.
type Flare = Cue & { born: number }
type Zone = Battle['zones'][number]
const at = (p: Position) => position(p, p.y * scale)
const wrap = (x: number) => x - Math.floor(x)
/** A repeatable scatter value: replays throw the same sparks. */
const roll = (a: number, b = 0) => wrap(Math.sin(a * 12.9898 + b * 78.233) * 43758.5453)
const lines: Partial<Record<Zone['kind'], [kind: number, hue: string]>> = {
  aegis: [panes.aegis, '#7cc8ff'],
  gate: [panes.gate, '#ffcf6a'],
  fork: [panes.fork, '#ffffff'],
  storm: [panes.storm, '#8f9cff'],
  portal: [panes.portal, '#a68bff'],
  mirror: [panes.mirror, '#eaf4ff'],
  reverse: [panes.reverse, '#c9fff0'],
  pillar: [panes.pillar, '#9fb0ff'],
}
/** What a standing area does to the ground while it lasts. */
const soil: Partial<Record<Zone['kind'], Reaction>> = {
  spring: { wet: 0.5, burn: -0.5 },
  trap: { frost: 0.6 },
  freeze: { frost: 0.4 },
  well: { push: -0.9, stir: 0.7 },
  hush: { push: -0.5, stir: 0.3 },
  storm: { stir: 0.3 },
  reverse: { push: 0.4, stir: 0.6 },
  mist: { wet: 0.15 },
  hasteAura: { stir: 0.25 },
}
const life: Record<Cue['kind'], number> = {
  skill: 26, cast: 14, beam: 24, link: 17, hit: 22, heal: 34, fall: 44, burst: 30, clash: 24, ward: 24, pulse: 30, split: 14,
}

export function choreography(b: Brushes, trace: Trace) {
  const queue: Flare[] = []
  const trails = new Map<number, T.Vector3[]>()
  let current: Battle | undefined
  let place: Habitat
  let herd: Troupe
  const p = new T.Vector3(), q = new T.Vector3(), side = new T.Vector3(), up = new T.Vector3(0, 1, 0), forward = new T.Vector3()
  const ground = (x: number, z: number, y = 0.09) => new T.Vector3(x, y, z)

  function update(fight: Battle, habitat: Habitat, animals: Troupe) {
    place = habitat
    herd = animals
    if (current === fight) return
    release()
    current = fight
  }
  function release() {
    current = undefined
    queue.length = 0
    trails.clear()
    trace.marks.fill(0)
    trace.bend.fill(0)
    trace.version++
  }
  function step(fight: Battle) {
    for (const cue of fight.events) {
      queue.push({ ...cue, born: fight.frame })
      react(trace, cue, place.surface)
    }
    let expired = 0
    while (expired < queue.length && queue[expired].born < fight.frame - 46) expired++
    if (expired) queue.splice(0, expired)
    const live = new Set<number>()
    for (const m of fight.missiles) {
      live.add(m.id)
      const samples = trails.get(m.id) ?? [at(m.cast.origin)]
      samples.push(at(m))
      if (samples.length > 13) samples.shift()
      trails.set(m.id, samples)
      if ((fight.frame + m.id) % 4 === 0) wake(trace, m, place.surface)
    }
    for (const id of trails.keys()) if (!live.has(id)) trails.delete(id)
    if (fight.frame % 6 === 0) settle(trace, 0.1)
    if (fight.frame % 9 === 0)
      for (const z of fight.zones) {
        const r = soil[z.kind]
        if (r) leave(trace, r, { x: z.center.x * scale, z: z.center.z * scale, radius: Math.max(1, z.radius * scale) }, 0.22, place.surface)
      }
    // One print per stride and side, under the feet that just landed.
    for (const u of fight.fighters) {
      if (!u.hp || (fight.frame + u.animal.id * 3) % 11) continue
      const s = sizeFor(u), foot = (Math.floor(u.steps / 14) % 2) * 2 - 1
      tread(trace, u.x * scale - Math.sin(u.heading) * 0.2 * foot * s, u.z * scale + Math.cos(u.heading) * 0.2 * foot * s, s, place.surface)
    }
  }

  // --- shared physical events ---
  function discharge(a: T.Vector3, z: T.Vector3, w: number, hue: string, i: number, seed: number, forks: number, parts = 9) {
    let last = a
    const reach = a.distanceTo(z)
    side.subVectors(z, a).cross(up).normalize()
    for (let k = 1; k <= parts; k++) {
      const t = k / parts
      const next = new T.Vector3().lerpVectors(a, z, t)
      if (k < parts) {
        const off = Math.min(0.42, reach * 0.11)
        next.addScaledVector(side, (roll(seed, k) - 0.5) * 2 * off)
        next.y = Math.max(0.05, next.y + (roll(seed + 3, k) - 0.5) * 2 * off)
      }
      b.stroke(last, next, w, hue, i, strokes.spark, seed)
      if (forks && k < parts && roll(seed + 9, k) < forks) {
        const tip = next.clone().addScaledVector(side, (roll(seed + 5, k) - 0.5) * 1.5)
        tip.y = Math.max(0.05, tip.y + (roll(seed + 7, k) - 0.7) * 0.9)
        tip.lerp(z, 0.12)
        b.stroke(next, tip, w * 0.55, hue, i * 0.7, strokes.spark, seed + k)
      }
      last = next
    }
  }
  function dust(centre: T.Vector3, r: number, k: number, amount: number, seed: number) {
    const count = Math.round(12 * amount)
    for (let i = 0; i < count; i++) {
      const a = (i / count) * tau + roll(seed, i)
      const reach = r * (0.55 + 0.75 * k) * (0.7 + 0.5 * roll(seed + 1, i))
      p.set(centre.x + Math.cos(a) * reach, 0.18 + k * 0.5 * roll(seed + 2, i), centre.z + Math.sin(a) * reach * 0.94)
      b.puff(p, 0.28 + r * 0.24 * (0.4 + k), place.surface.dust, 0.42 * (1 - k) ** 1.4, i + seed)
    }
  }
  function sparks(centre: T.Vector3, age: number, hue: string, count: number, speed: number, k: number, seed: number) {
    for (let i = 0; i < count; i++) {
      const a = roll(seed, i) * tau, lift = 0.35 + roll(seed + 1, i) * 1.1, v = speed * (0.4 + roll(seed + 2, i))
      const t = age / 60, before = Math.max(0, t - 0.035)
      const place_ = (time: number, out: T.Vector3) =>
        out.set(centre.x + Math.cos(a) * v * time, centre.y + lift * speed * 0.6 * time - 6.5 * time * time, centre.z + Math.sin(a) * v * time)
      if (place_(t, p).y < 0.04) continue
      b.stroke(place_(before, q), p, 0.03 * (1 - k * 0.6), hue, 3 * (1 - k), strokes.spark, i)
    }
  }
  function frost(centre: T.Vector3, r: number, k: number, count: number, seed: number) {
    for (let i = 0; i < count; i++) {
      const a = roll(seed, i) * tau, reach = r * (0.2 + 0.9 * roll(seed + 1, i)) * Math.min(1, k * 3)
      p.set(centre.x + Math.cos(a) * reach, 0.05 + 0.2 * roll(seed + 2, i) * (1 - k), centre.z + Math.sin(a) * reach)
      b.chip(p, 0.045 + 0.05 * roll(seed + 3, i), 2.6, '#dff3ff', 0.9 * (1 - k), [roll(seed, i + 9) - 0.5, a, roll(seed + 4, i) - 0.5])
    }
    b.puff(p.set(centre.x, 0.3, centre.z), r * (0.9 + k), '#e6f4ff', 0.34 * (1 - k), seed)
  }
  /** The mark an element leaves when it lands. */
  function landing(element: Element, centre: T.Vector3, r: number, k: number, age: number, seed: number, detail: number, power: number) {
    const [hue, pale] = palette[element]
    b.pool(ground(centre.x, centre.z), r * 1.7, hue, (1 - k) * 1.1 * power)
    b.dot(centre, r * (0.9 + 0.7 * k), pale, (1 - k) ** 2 * 1.5 * power)
    if (element === 'fire') {
      for (let i = 0; i < Math.round(3 + 7 * detail); i++) {
        const a = roll(seed, i) * tau, reach = r * 0.55 * roll(seed + 1, i) * (0.4 + k)
        p.set(centre.x + Math.cos(a) * reach, centre.y - 0.25 + k * (0.5 + roll(seed + 2, i) * 0.8), centre.z + Math.sin(a) * reach)
        b.fire(p, r * (0.34 + 0.4 * roll(seed + 3, i)) * (1 - k * 0.4), 1.7 * power, seed + i, 0, (1 - k) ** 0.8)
        if (k > 0.3) b.puff(p.setY(p.y + 0.35), r * 0.5, '#3b3632', 0.3 * (1 - k) * detail, seed + i)
      }
      b.bend(p.set(centre.x, centre.y + 0.4 + k, centre.z), r * 1.4, bends.heat, 0.5 * (1 - k))
      sparks(centre, age, '#ffb057', Math.round(8 * detail), 3.4, k, seed)
    } else if (element === 'ice') frost(ground(centre.x, centre.z), r, k, Math.round(4 + 12 * detail), seed)
    else if (element === 'bolt') {
      for (let i = 0; i < Math.round(2 + 3 * detail); i++) {
        const a = roll(seed + Math.floor(age / 3), i) * tau
        q.set(centre.x + Math.cos(a) * r * 1.25, 0.08, centre.z + Math.sin(a) * r * 1.25)
        discharge(centre, q.clone(), 0.05, hue, 1.7 * (1 - k) * power, seed + i + Math.floor(age / 3), 0.25, 5)
      }
    } else if (element === 'venom') {
      for (let i = 0; i < Math.round(4 + 9 * detail); i++) {
        const a = roll(seed, i) * tau, v = r * (0.5 + roll(seed + 1, i)), t = k
        p.set(centre.x + Math.cos(a) * v * t, centre.y + (1.3 * roll(seed + 2, i) + 0.5) * t - 2.4 * t * t, centre.z + Math.sin(a) * v * t)
        if (p.y > 0.03) b.chip(p, 0.05 + 0.05 * roll(seed + 3, i), 1.1, i % 3 ? '#8fc02c' : '#d5ee7a', 1 - k * 0.5, [i, a, 0])
      }
      b.puff(centre, r * (0.6 + 0.6 * k), '#a9c653', 0.3 * (1 - k), seed)
    } else if (element === 'gravity') {
      b.bend(centre, r * (2 - k), bends.pull, 1.4 * (1 - k))
      for (let i = 0; i < Math.round(9 * detail); i++) {
        const a = roll(seed, i) * tau + k * 3, far = r * 1.5 * (1 - k) * (0.4 + roll(seed + 1, i))
        p.set(centre.x + Math.cos(a) * far, centre.y - 0.2 + 0.4 * roll(seed + 2, i), centre.z + Math.sin(a) * far)
        b.chip(p, 0.045, 1, place.surface.dust, 0.9, [i, a, k * 9])
      }
    } else if (element === 'wind') {
      for (let i = 0; i < Math.round(3 + 5 * detail); i++) {
        const a = roll(seed, i) * tau + k * 2.4, reach = r * (0.4 + 1.1 * k)
        p.set(centre.x + Math.cos(a) * reach, 0.25 + 0.7 * roll(seed + 1, i), centre.z + Math.sin(a) * reach)
        q.set(centre.x + Math.cos(a + 0.75) * reach * 1.08, p.y + 0.12, centre.z + Math.sin(a + 0.75) * reach * 1.08)
        b.stroke(p, q, 0.075, '#f2fffb', 0.95 * (1 - k), strokes.gust, i)
      }
      dust(ground(centre.x, centre.z), r * 0.8, k, 0.5 * detail, seed)
    } else {
      b.dot(centre, r * 1.8 * (1 - k), hue, 1.4 * (1 - k) * power)
      sparks(centre, age, '#fff1b8', Math.round(6 * detail), 2.4, k, seed)
    }
  }
  function laser(a: T.Vector3, z: T.Vector3, element: Element, k: number, seed: number, power: number, busy: boolean) {
    const [hue, pale] = palette[element]
    // Full output for a moment, then the beam thins out and dies.
    const open = clamp(k * 9, 0, 1), close = clamp((1 - k) * 1.65, 0, 1)
    const flicker = 0.93 + 0.07 * Math.sin(seed + k * 190)
    const w = 0.44 * open * close ** 0.8 * flicker * (0.7 + 0.3 * power)
    const i = (0.55 + 0.6 * power) * close
    b.stroke(a, z, w, hue, i, strokes.laser, seed, 1)
    b.stroke(a, z, w * 2.6, hue, 0.24 * i, strokes.trail, 0, 1)
    b.dot(a, 0.5 * open * close + 0.12, pale, 2.6 * i)
    b.dot(z, 0.95 * open * close, pale, 2.5 * i)
    b.dot(z, 1.9 * close, hue, 0.8 * i)
    b.pool(ground((a.x + z.x) / 2, (a.z + z.z) / 2), a.distanceTo(z) * 0.42, hue, 0.35 * i)
    b.pool(ground(z.x, z.z), 1.6, hue, 1.3 * i)
    if (busy) return
    // Stray filaments leave the main beam and bend back to it.
    side.subVectors(z, a).cross(up).normalize()
    for (let n = 0; n < 4; n++) {
      const t = roll(seed, n) * 0.7 + 0.08, reach = 0.09 + 0.13 * roll(seed + 1, n)
      const from = new T.Vector3().lerpVectors(a, z, t), to = new T.Vector3().lerpVectors(a, z, t + reach)
      const mid = new T.Vector3().lerpVectors(from, to, 0.5).addScaledVector(side, (roll(seed + 2, n + Math.floor(k * 9)) - 0.5) * 1.1)
      mid.y += (roll(seed + 3, n + Math.floor(k * 9)) - 0.4) * 0.6
      discharge(from, mid, 0.035, hue, 1.2 * i, seed + n, 0, 3)
      discharge(mid, to, 0.03, hue, i, seed + n + 20, 0, 3)
    }
    for (let n = 1; n < 7; n++) b.bend(p.lerpVectors(a, z, n / 7), 0.62, bends.heat, 0.34 * close)
  }

  // --- one animal ---
  function presence(u: Fighter, now: number, frame: number, t: number, visual: VisualPlan, selected: boolean, crowd: number) {
    const s = sizeFor(u)
    if (!u.hp) {
      b.shade(position(u, 0.05), 0.95 * s, 0.32)
      return
    }
    const element = u.animal.spell[0].element
    const [hue, pale] = palette[element]
    const base = position(u, 0.05)
    b.shade(base, 1.02 * s, 0.5)
    b.limits(base.setY(0.16), 0.86 * s, selected ? '#ffffff' : team[u.side], selected ? 1 : 0.86)
    if (selected) b.limits(base, 0.96 * s, '#ffffff', 0.9)
    const weight = visual.matches(u.body.actor.id, u.plan[0].elements) ? 1 : 0.24
    const detail = visual.particles * weight
    const muzzle = herd.spot(u, 'muzzle')
    const charge = chargeRatio(u, frame)
    if (charge > 0) {
      // Energy condenses in front of the nose. The animal does not mind.
      const pulse = 0.85 + 0.15 * Math.sin(t * 30 * (0.4 + charge))
      const r = s * (0.1 + 0.34 * charge * charge) * pulse
      b.dot(muzzle, r * 1.8, hue, (0.7 + charge * 1.6) * weight)
      b.dot(muzzle, r * 0.75, pale, (0.8 + charge * 2.4) * weight)
      b.pool(position(u, 0.09), 1.7 * s, hue, charge * 0.6 * weight)
      const motes = Math.round((3 + 9 * detail) * (0.4 + charge))
      for (let i = 0; i < motes; i++) {
        const phase = wrap(t * 1.7 + i * 0.618), far = (1 - phase) ** 1.5 * 0.95 * s
        const a = i * 2.4 + phase * 3.4, tilt = i * 1.7
        const spot = (f: number, out: T.Vector3) =>
          out.set(muzzle.x + Math.cos(a) * f, muzzle.y + Math.sin(tilt) * f * 0.7, muzzle.z + Math.sin(a) * f)
        b.stroke(spot(far * 1.22, q), spot(far, p), 0.025 * s, hue, 1.9 * phase * weight, strokes.spark, i)
      }
      if (element === 'gravity') b.bend(muzzle, s * (0.5 + charge * 0.8), bends.pull, charge * 0.9 * weight)
      else if (element === 'fire' || element === 'light') b.bend(p.copy(muzzle).setY(muzzle.y + 0.2), s * 0.7, bends.heat, charge * 0.45 * weight)
      else if (element === 'bolt' && crowd < 30) {
        const seed = Math.floor(t * 18) + u.animal.id * 7
        const crown = herd.spot(u, 'crown')
        q.copy(herd.spot(u, 'chest')).setY(0.8 * s)
        if (roll(seed) < 0.35 + charge * 0.5) discharge(crown, muzzle, 0.028 * s, hue, 1.4 * weight, seed, 0.2, 5)
        if (roll(seed + 1) < charge * 0.7) discharge(muzzle, q.clone(), 0.026 * s, hue, 1.2 * weight, seed + 4, 0.2, 5)
      } else if (element === 'ice') b.puff(p.copy(muzzle).setY(muzzle.y - 0.1 - 0.2 * charge), 0.4 * s * charge, '#e9f7ff', 0.4 * charge * weight, u.wave)
    }
    const release = clamp(1 - (now - u.lastCast) / 11, 0, 1)
    if (release > 0) {
      b.dot(muzzle, s * (0.55 + 0.5 * (1 - release)), pale, 2.8 * release * weight)
      if (crowd < 30) b.bend(muzzle, s * (1.4 - release * 0.8), bends.ring, 0.5 * release * weight)
    }
    if (u.cursed > frame) {
      const above = herd.spot(u, 'crown')
      for (let i = 0; i < 3; i++) b.puff(p.set(above.x + 0.2 * Math.sin(t * 2 + i * 2.1) * s, above.y + 0.22 * s, above.z + 0.18 * Math.cos(t * 2 + i * 2.1) * s), 0.24 * s, '#5d4a6b', 0.46, i)
    }
    if (u.blessed > frame) {
      b.dot(herd.spot(u, 'chest'), 1.15 * s, '#ffe08a', 0.55)
      b.pool(position(u, 0.09), 1.3 * s, '#ffd877', 0.7)
    }
    if (u.stun > frame)
      for (let i = 0; i < 3; i++) {
        const a = t * 4 + (i * tau) / 3, above = herd.spot(u, 'crown')
        b.dot(p.set(above.x + Math.cos(a) * 0.32 * s, above.y + 0.12, above.z + Math.sin(a) * 0.32 * s), 0.1 * s, '#fff3c2', 2)
      }
    if (u.body.actor.readTagCount('State.Chill') && detail > 0.1) b.puff(p.copy(base).setY(0.35 * s), 0.6 * s, '#e3f3ff', 0.22, u.wave)
    if (u.morphed > frame && Math.sin(t * 9 + u.wave) > 0.55) {
      const a = Math.floor(t * 9) * 2.4
      q.copy(herd.spot(u, 'chest'))
      discharge(q.clone(), p.set(q.x + Math.cos(a) * s, q.y + 0.5 * s, q.z + Math.sin(a) * s).clone(), 0.02, '#cfe0ff', 1.1, Math.floor(t * 9), 0.3, 4)
    }
  }

  function skillInProgress(fight: Battle, u: Fighter, t: number, visual: VisualPlan) {
    if (!u.skillEnd || !u.hp || u.animal.skill !== 'meteor') return
    const v = fight.fighters[u.locked]
    if (!v) return
    const charge = chargeRatio(u, fight.frame)
    const weight = visual.matches(u.body.actor.id, u.plan[0].elements) ? 1 : 0.4
    const mark = position(v, 0.16)
    b.limits(mark, 4.15, team[u.side], 0.95)
    b.shade(mark, 1.2 + 2.6 * charge, 0.12 + 0.42 * charge)
    b.pool(mark, 4.2, '#ff8a3d', 0.5 * charge * weight)
    // The rock enters from outside the frame and only falls at the end.
    const left = (u.skillEnd - fight.frame) / 60
    const high = 17 * Math.min(1, left / 1.1) ** 1.25
    if (high > 16.5) return
    const lean = u.side === 'dawn' ? -0.42 : 0.42
    const rock = position(v, high + 0.6)
    rock.x += high * lean
    b.stone(rock, 1.75, 1, 0.95, [t * 2, t, 0], u.animal.id)
    b.dot(rock, 2.6, '#ff9a45', 1.6 * weight)
    for (let i = 0; i < 9; i++) {
      const k = i / 9
      p.set(rock.x + lean * k * 3.6 + 0.3 * Math.sin(i * 3 + t * 8), rock.y + k * 3.6, rock.z + 0.3 * Math.cos(i * 2 + t * 7))
      b.fire(p, 1.15 * (1 - k * 0.6), 1.9, i, -lean, 1 - k * 0.7)
      if (i > 3) b.puff(p.setY(p.y + 1), 1 + k, '#4a423c', 0.42 * (1 - k), i)
    }
    b.bend(rock, 2.6, bends.heat, 0.8)
  }

  function standing(z: Zone, fight: Battle, t: number, busy: boolean, visual: VisualPlan) {
    const k = z.kind, centre = position(z.center, 0.1), r = z.radius * scale
    const born = clamp((fight.frame + 1) / 12, 0, 1)
    const strength = Math.min(1, (z.end - fight.frame) / 20) * born * (visual.matches(z.owner.body.actor.id, z.owner.plan[0].elements) ? 1 : 0.4)
    const detail = visual.particles
    if (z.pair) {
      const [a, d] = z.pair.map((f) => herd.spot(f, 'chest').clone())
      const hostile = k === 'tether'
      const hue = hostile ? '#9aa8ff' : '#8ff0c0'
      if (hostile) discharge(a, d, 0.05, hue, 1.5 * strength, Math.floor(t * 15), 0.12, 11)
      else {
        b.stroke(a, d, 0.09, hue, 0.9 * strength, strokes.trail, 0, 1)
        for (let i = 0; i < 4; i++) b.dot(p.lerpVectors(a, d, wrap(t * 0.55 + i / 4)), 0.17, '#e9fff4', 1.7 * strength)
      }
      return
    }
    if (k === 'golem') {
      // A cairn: flat river stones, patiently balanced.
      const size = z.small ? 0.6 : 1
      b.shade(centre, 1.1 * size, 0.5)
      let y = 0
      for (const [i, w] of [1.05, 0.86, 0.68, 0.5, 0.34].entries()) {
        const h = w * 0.34 * size
        b.stone(p.set(centre.x + Math.sin(i * 2.3) * 0.06 * size, y + h, centre.z + Math.cos(i * 3.1) * 0.05 * size), w * size, 0.62, 0, [0, i * 1.9, Math.sin(i * 5) * 0.06], i)
        y += h * 1.78
      }
      b.limits(position(z.center, 0.16), r, team[z.owner.side], 0.8)
      return
    }
    const line = lines[k]
    if (line) {
      const a = centre.clone(), d = centre.clone()
      a.z -= r
      d.z += r
      a.y = d.y = 0.02
      const tall = k === 'pillar' ? 2.7 : 2.1
      b.wall(a, d, line[0], tall, line[1], (busy ? 0.6 : 0.95) * strength)
      b.pool(centre, r * 0.9, line[1], 0.35 * strength)
      for (let i = 0; i < 5; i++) b.bend(p.lerpVectors(a, d, (i + 0.5) / 5).setY(1.05), 1.15, k === 'portal' ? bends.pull : bends.lens, 0.42 * strength)
      if (k === 'pillar' || k === 'storm') {
        const seed = Math.floor(t * 13)
        for (const y of k === 'pillar' ? [0.5, 1.4, 2.2] : [1.1]) {
          discharge(a.clone().setY(y), d.clone().setY(y + 0.2), 0.055, line[1], 1.6 * strength, seed + y * 9, 0.2, 10)
        }
        for (const e of [a, d]) b.dot(p.copy(e).setY(tall * 0.5), 0.6, line[1], 1.2 * strength)
      }
      if (z.exit) {
        const e = at(z.exit)
        b.dome(e, 0.75, '#a68bff', strength, up, wrap(t * 0.8))
        b.bend(e, 1.5, bends.pull, 1.1 * strength)
      }
      return
    }
    if (!r) return
    b.limits(position(z.center, 0.16), r, team[z.owner.side], 0.95)
    if (k === 'spring') {
      b.pool(centre, r, '#9fe3d8', 0.55 * strength)
      for (let i = 0; i < 4; i++) {
        const q_ = wrap(t * 0.5 + i / 4)
        b.band(centre, r * (0.15 + 0.85 * q_), '#dffaf4', 0.32 * (1 - q_) * strength)
      }
      for (let i = 0; i < Math.round(4 + 12 * detail); i++) {
        const f = wrap(t * 0.9 + i * 0.37), a = i * 2.4
        p.set(centre.x + Math.cos(a) * 0.55 * f, 0.1 + 3.4 * f * (1 - f), centre.z + Math.sin(a) * 0.55 * f)
        b.chip(p, 0.05, 1.7, '#d9f6ff', 0.85 * strength, [0, a, f])
      }
    } else if (k === 'well') {
      b.bend(p.copy(centre).setY(0.7), r * 1.05, bends.pull, 1.5 * strength)
      b.shade(centre, r * 0.6, 0.5 * strength)
      // Not a bolt: the core pool holds live projectiles and nothing else.
      p.copy(centre).setY(0.85)
      b.dome(p, 0.42 * strength + 0.01, '#8d6bff', 1.5 * strength, up, wrap(t * 1.4))
      b.dot(p, 0.8, colors('gravity'), 1.1 * strength)
      for (let i = 0; i < Math.round(10 + 22 * detail); i++) {
        const f = wrap(t * 0.42 + i * 0.283), far = r * (1 - f) ** 0.7, a = i * 2.4 + f * 5
        p.set(centre.x + Math.cos(a) * far, 0.1 + 0.75 * f * f, centre.z + Math.sin(a) * far)
        if (i % 3) b.chip(p, 0.05, 1.4, i % 2 ? place.surface.dust : place.grass.tip, 0.95 * strength, [t * 5 + i, a, i])
        else b.puff(p, 0.34 * (1 - f) + 0.1, place.surface.dust, 0.3 * strength, i)
      }
    } else if (k === 'hush') {
      // A pocket without air: sound, dust and light slow down inside.
      b.dome(centre, r * 0.98, '#dfe7f5', 0.8 * strength, up, wrap(t * 0.6))
      b.bend(p.copy(centre).setY(0.6), r, bends.lens, 0.95 * strength)
      b.shade(centre, r, 0.36 * strength)
    } else if (k === 'trap' || k === 'freeze') {
      b.pool(centre, r, '#cfeaff', 0.55 * strength)
      for (let i = 0; i < Math.round(6 + 16 * detail); i++) {
        const a = i * 2.4, far = r * Math.sqrt(roll(i, 3)) * 0.95
        b.chip(p.set(centre.x + Math.cos(a) * far, 0.08, centre.z + Math.sin(a) * far), 0.08 + 0.05 * roll(i), 2.4, '#e4f5ff', 0.9 * strength, [roll(i, 5) - 0.5, a, roll(i, 6) - 0.5])
        if (i % 4 === 0) b.puff(p.setY(0.3), 0.55, '#e8f5ff', 0.24 * strength, i)
      }
    } else if (k === 'mist') {
      for (let i = 0; i < Math.round(9 + 12 * detail); i++) {
        const a = i * 2.4 + t * 0.12, far = r * Math.sqrt(roll(i, 7))
        b.puff(p.set(centre.x + Math.cos(a) * far, 0.45 + 0.5 * roll(i, 8), centre.z + Math.sin(a) * far), 1.05, '#f3f6f7', 0.36 * strength, i)
      }
    } else if (k === 'channel') {
      for (let i = 0; i < 3; i++) {
        const f = wrap(t * 0.55 + i / 3)
        b.band(centre, r * f, '#ffe9a8', 0.42 * (1 - f) * strength)
      }
      for (let i = 0; i < Math.round(5 + 9 * detail); i++) {
        const f = wrap(t * 0.5 + i * 0.31), a = i * 2.4
        b.dot(p.set(centre.x + Math.cos(a) * r * 0.7, 0.15 + f * 1.4, centre.z + Math.sin(a) * r * 0.7), 0.12, '#fff0bd', 1.4 * (1 - f) * strength)
      }
    } else {
      // Moving air for everything that speeds the herd up.
      b.pool(centre, r, '#dcfff4', 0.24 * strength)
      for (let i = 0; i < Math.round(6 + 10 * detail); i++) {
        const a = t * 1.9 + i * 2.4, far = r * (0.45 + 0.5 * roll(i, 2)), y = 0.2 + 0.9 * roll(i, 4)
        p.set(centre.x + Math.cos(a) * far, y, centre.z + Math.sin(a) * far)
        q.set(centre.x + Math.cos(a + 0.6) * far, y + 0.05, centre.z + Math.sin(a + 0.6) * far)
        b.stroke(p, q, 0.06, '#f4fffb', 0.75 * strength, strokes.gust, i)
      }
    }
  }

  function flying(shot: Missile, visual: VisualPlan, crowded: boolean, lead: (kind: string, at: Position) => boolean, fade: number, calm: boolean) {
    const { source, node } = shot.cast
    const element = node.elements[0], second = node.elements[1]
    const [hue, pale] = palette[element]
    const marked = visual.matches(source.body.actor.id, node.elements)
    const core = at(shot)
    const base = clamp(shot.radius * scale * 0.8, 0.16, 0.34)
    const r = base * (0.82 + 0.16 * clamp((node.power * shot.cast.ratio) / 15, 0, 2)) * fade
    forward.copy(core).sub(at(shot.previous))
    if (forward.lengthSq() < 0.000001) forward.set(Math.cos(shot.heading), 0, Math.sin(shot.heading))
    forward.normalize()
    // The first metre leaves from the animal's mouth.
    if (shot.age < 9 && !crowded && core.distanceTo(herd.spot(source, 'muzzle')) < 3) core.lerp(herd.spot(source, 'muzzle'), (1 - shot.age / 9) ** 2 * 0.8)
    b.bolt(core, forward, r, element, hue, team[source.side], marked ? 1 : 0.32, shot.id)
    if (!marked) return
    b.shade(ground(core.x, core.z, 0.06), r * 1.5, 0.3)
    const path = trails.get(shot.id)
    if (path && visual.trail > 0) {
      const start = Math.max(1, path.length - visual.trail)
      for (let i = start; i < path.length; i++) {
        const k = (i - start + 1) / (path.length - start)
        b.stroke(path[i - 1], path[i], r * (0.35 + 0.75 * k) * (element === 'wind' ? 1.3 : 1), second && i % 2 ? colors(second) : hue, 0.85 * k, strokes.trail, 0, (i - start) / (path.length - start))
      }
    }
    const detail = visual.particles
    if (detail < 0.12 || !lead('bolt', shot)) return
    b.dot(core, r * 3.4, hue, 0.95 * visual.glow * 2)
    b.pool(ground(core.x, core.z), r * 5, hue, 0.45 * visual.glow * 2)
    if (calm) return
    side.crossVectors(forward, up).normalize()
    const many = visual.cinematic ? 1.6 : 1
    for (let i = 0; i < Math.round(3 * many + 5 * detail); i++) {
      const back = (i + 1) * r * 0.75, w = Math.sin(shot.age * 0.5 + i * 2.1) * r * 0.55
      p.copy(core).addScaledVector(forward, -back).addScaledVector(side, w)
      if (element === 'fire') {
        b.fire(p.setY(p.y + 0.05 * i), r * (1.25 - 0.1 * i), 1.6, shot.id + i, 0, 0.9 - i * 0.09)
        if (i > 3) b.puff(p.setY(p.y + 0.12), r * 1.4, '#4b443f', 0.22, i)
      } else if (element === 'ice') {
        b.chip(p, r * 0.28, 2.2, '#e8f7ff', 0.9, [shot.age * 0.2 + i, i, 0])
        if (i % 2) b.puff(p, r * 1.2, '#e4f3ff', 0.18, i)
      } else if (element === 'bolt') {
        const seed = Math.floor(shot.age / 2) + shot.id
        if (i < 3) {
          q.copy(p).addScaledVector(side, (roll(seed, i) - 0.5) * 1.1).setY(Math.max(0.05, core.y - roll(seed + 1, i) * 0.9))
          discharge(core.clone(), q.clone(), 0.024, hue, 1.4, seed + i, 0, 4)
        }
      } else if (element === 'venom') {
        const f = wrap(shot.age * 0.05 + i * 0.29)
        b.chip(p.setY(core.y - f * f * 0.9), r * 0.3 * (1 - f * 0.4), 1.5, '#b8dc52', 0.95, [0, i, 0])
      } else if (element === 'gravity') {
        const a = shot.age * 0.33 + i * 2.1
        p.copy(core).addScaledVector(side, Math.cos(a) * r * 2).setY(core.y + Math.sin(a) * r * 1.6)
        b.chip(p, 0.04, 1.2, place.surface.dust, 0.9, [a, i, 0])
      } else if (element === 'wind') {
        const a = shot.age * 0.42 + i * 1.2
        p.copy(core).addScaledVector(forward, -r * 0.5).addScaledVector(side, Math.cos(a) * r * 1.7)
        p.y += Math.sin(a) * r * 1.5
        q.copy(p).addScaledVector(forward, -r * 4)
        b.stroke(q, p, 0.035, '#f1fffa', 0.8, strokes.trail)
      } else b.dot(p, r * (1.1 - i * 0.08), pale, 0.7 - i * 0.07)
    }
    if (element === 'gravity') b.bend(core, r * 5, bends.pull, 0.85)
    else if (node.form === 'orb') b.bend(core, r * 4, bends.lens, 0.5)
  }

  function draw(fight: Battle, t: number, calm: boolean, after: number, observation: Observation, habitat: Habitat, animals: Troupe) {
    update(fight, habitat, animals)
    const visual = plan(
      observation,
      { missiles: fight.missiles.length, fields: fight.fields.length, zones: fight.zones.length, cues: queue.length },
      calm,
    )
    const { matches, particles: detail, analysis } = visual
    const crowd = fight.fighters.length
    const now = fight.frame + after
    for (const u of fight.fighters)
      presence(u, now, fight.frame, t, visual, observation.mode === 'focus' && u.body.actor.id === observation.actor, crowd)
    if (after >= 46) return visual
    const fade = Math.max(0, 1 - after / 23)
    const busy = visual.density > 0.22 && observation.adaptive
    const seen = new Set<string>()
    /** In a crowd, one event per patch of ground keeps its decoration. */
    function lead(kind: string, spot: Position) {
      if (!busy) return true
      const id = kind + '/' + Math.round(spot.x / 55) + '/' + Math.round(spot.z / 55)
      if (seen.has(id)) return false
      seen.add(id)
      return true
    }
    if (fade > 0) {
      for (const u of fight.fighters) skillInProgress(fight, u, t, visual)
      for (const z of fight.zones) standing(z, fight, t, busy, visual)
      for (const field of fight.fields) {
        const { cast, center, radius, end } = field
        const marked = matches(cast.source.body.actor.id, cast.node.elements)
        const element = cast.node.elements[0], r = radius * scale
        b.limits(position(center, 0.16), r, team[cast.source.side], marked ? 1 : 0.6)
        if (!lead('field', center)) continue
        const spot = position(center, 0.1), weight = marked ? 1 : 0.3
        const k = clamp((fight.frame + 60 - end) / 12, 0.13, 1)
        b.pool(spot, r * k, colors(element), 0.8 * weight)
        const beat = wrap(t * 1.15)
        b.band(spot, r * k * beat, palette[element][1], 0.4 * (1 - beat) * weight)
        const count = Math.round((3 + 8 * detail) * weight)
        for (let i = 0; i < count; i++) {
          const a = i * 2.4 + t * 0.6, far = r * k * Math.sqrt((i + 0.5) / count) * 0.92, f = wrap(t * 0.9 + i * 0.31)
          p.set(spot.x + Math.cos(a) * far, 0.12 + f * 0.7, spot.z + Math.sin(a) * far)
          if (element === 'fire') b.fire(p.setY(0.3), 0.42, 1.5, i, 0, 0.85)
          else if (element === 'ice') b.chip(p.setY(0.1), 0.09, 2.4, '#e2f4ff', 0.9, [0.3 * Math.sin(i), a, 0.3])
          else if (element === 'bolt' && i % 2) discharge(p.clone().setY(0.08), q.set(p.x + Math.sin(i * 5 + Math.floor(t * 12)) * 0.8, 0.5, p.z + 0.4).clone(), 0.03, colors('bolt'), 1.4, i + Math.floor(t * 12), 0.2, 4)
          else if (element === 'gravity') b.chip(p, 0.05, 1.2, place.surface.dust, 0.9 * (1 - f), [t * 3, a, i])
          else if (element === 'venom') b.puff(p.setY(0.25), 0.4, '#a8c94f', 0.24, i)
          else if (element === 'wind') b.stroke(p.setY(0.25 + 0.4 * f), q.set(p.x + 0.5, p.y, p.z + 0.2), 0.05, '#f2fffb', 0.7, strokes.gust, i)
          else b.dot(p, 0.13, '#fff3c4', 1.5 * (1 - f))
        }
        if (element === 'gravity') b.bend(spot, r * 1.05, bends.pull, 1.1 * weight)
        if (element === 'fire') b.bend(spot.clone().setY(0.9), r, bends.heat, 0.5 * weight)
      }
      for (const shot of fight.missiles) flying(shot, visual, crowd > 16, lead, fade, calm)
    }

    const span = (f: Flare) => (f.kind === 'link' && analysis ? 38 : f.ward === 'break' ? 30 : busy && f.kind !== 'beam' && f.kind !== 'fall' ? 14 : life[f.kind])
    const recent = queue.filter((f) => now - f.born < span(f)).reverse()
    for (const f of visual.cues(recent)) {
      const age = now - f.born, k = age / span(f), left = 1 - k
      const marked = matches(f.source, f.elements), weight = marked ? 1 : 0.25
      const centre = at(f.to), seed = f.born * 1.7 + f.unit * 3.1
      const target = fight.fighters.find((u) => u.body.actor.id === f.unit)
      if (f.ward) {
        if (!lead(f.ward + f.unit, f.to)) continue
        const s = target ? sizeFor(target) : 1
        const middle = target ? position(target, 0.92 * s) : centre
        const strong = visual.intensity('shield') * weight
        if (f.ward === 'absorb') {
          const blow = at(f.from).sub(middle).normalize()
          b.dome(middle, 1.16 * s, '#a9ddff', 0.8 * strong * Math.min(1, left * 1.6), blow, k)
          b.bend(middle, 1.3 * s, bends.ring, 0.35 * left * strong)
        } else if (f.ward === 'apply') {
          b.dome(middle, 1.16 * s * (0.75 + 0.25 * Math.min(1, k * 4)), '#c5e9ff', 0.6 * left * strong, up, k)
        } else {
          b.dome(middle, 1.16 * s * (1 + k * 0.5), '#d8f1ff', 1.3 * left ** 2 * strong, up, k)
          b.bend(middle, 1.3 * s + k * 1.8, bends.ring, 1.1 * left * strong)
          for (let i = 0; i < (calm ? 4 : 12); i++) {
            const a = roll(seed, i) * tau, y = roll(seed + 1, i) * 2 - 1, far = (1.1 + k * 1.2) * s, flat = Math.sqrt(1 - y * y)
            b.chip(p.set(middle.x + Math.cos(a) * far * flat, Math.max(0.05, middle.y + y * far - k * k * 1.2), middle.z + Math.sin(a) * far * flat), 0.1 * left, 1.8, '#dff4ff', 1.2 * left, [i, a, k * 5])
          }
        }
        continue
      }
      if (f.kind === 'split') {
        if (marked && lead('split', f.to)) b.bend(centre, 0.4 + k * 0.9, bends.ring, 0.6 * left)
        continue
      }
      if (!lead(f.kind + (marked ? '*' : ''), f.to) && !(analysis && f.kind === 'link')) continue
      const layer = f.kind === 'link' || f.kind === 'beam' ? 'link' : f.kind === 'skill' || f.kind === 'fall' ? 'skill' : 'impact'
      const power = weight * visual.intensity(layer)
      if (f.kind === 'beam') {
        const source = fight.fighters.find((u) => u.body.actor.id === f.source)
        const start = at(f.from)
        if (source) {
          const muzzle = herd.spot(source, 'muzzle')
          if (muzzle.distanceTo(start) < 3) start.copy(muzzle)
        }
        laser(start, centre, f.element, k, seed, power, busy)
        if (!busy) sparks(centre, age, palette[f.element][1], Math.round(12 * detail), 4.2, k, seed)
        if (k < 0.7 && !busy) dust(ground(centre.x, centre.z), 0.6, k / 0.7, 0.7 * power, seed)
        continue
      }
      if (f.kind === 'link') {
        // Discharges flicker between two shapes instead of fading.
        discharge(at(f.from), centre, 0.075 * (0.4 + 0.6 * left), f.element === 'bolt' ? colors('bolt') : colors(f.element), (1.1 + left) * power, seed + Math.floor(age / 4) * 11, busy ? 0 : 0.3, busy ? 6 : 10)
        b.dot(centre, 0.6 * left, palette.bolt[1], 1.8 * left * power)
        continue
      }
      if (f.kind === 'cast') continue
      if (f.kind === 'skill') {
        b.bend(centre, 0.7 + k * 1.6, bends.ring, 0.55 * left * power)
        b.dot(centre, 0.9 * left, palette[f.element][1], 1.4 * left * power)
        continue
      }
      if (f.kind === 'heal') {
        const s = target ? sizeFor(target) : 1
        b.pool(ground(centre.x, centre.z), 1.1 * s, '#c8f59a', 0.55 * left * power)
        for (let i = 0; i < Math.round(3 + 5 * detail); i++) {
          const a = i * 2.4 + seed
          b.dot(p.set(centre.x + Math.cos(a) * 0.5 * s, 0.25 + k * 1.5 + 0.3 * roll(seed, i), centre.z + Math.sin(a) * 0.45 * s), 0.13, '#e6ffb8', 1.5 * left * power)
        }
        continue
      }
      const wide = f.kind === 'burst' || f.kind === 'pulse' ? f.amount * scale : f.kind === 'fall' ? 1.9 : f.kind === 'clash' ? 1.1 : 0.62
      if (f.kind === 'burst' || f.kind === 'fall' || f.kind === 'clash') {
        // Pressure front: the air bends first, then the ground answers.
        const front = 1 - left ** 2.4
        b.bend(ground(centre.x, centre.z, 0.12), 0.4 + wide * 1.7 * front, bends.ring, 1.35 * left * power, true)
        b.band(ground(centre.x, centre.z), 0.3 + wide * 1.25 * front, palette[f.element][1], 0.6 * left ** 2 * power)
        if (!calm) dust(ground(centre.x, centre.z), wide, k, (0.5 + 0.8 * detail) * power, seed)
      }
      if (f.kind === 'fall') {
        const strike = f.element === 'bolt'
        if (strike && k < 0.55) {
          // Lightning comes down in three uneven flashes.
          const on = Math.floor(age / 4) % 2 === 0 ? 1 : 0.35
          discharge(new T.Vector3(centre.x + 1.4, 15, centre.z - 1.2), ground(centre.x, centre.z, 0.05), 0.17, colors('bolt'), 2.4 * on * power, seed + Math.floor(age / 8), 0.28, 13)
          b.pool(ground(centre.x, centre.z), 5, '#c9d4ff', 1.1 * on * left * power)
        }
        if (!strike) for (let i = 0; i < 6; i++) b.stone(p.set(centre.x + Math.cos(i * 1.05 + seed) * wide * (0.3 + k * 1.2), 0.15 + 3 * k * (1 - k) * (0.5 + roll(seed, i)), centre.z + Math.sin(i * 1.05 + seed) * wide * (0.3 + k * 1.2)), 0.34 * left + 0.05, 0.9, left, [age * 0.2 + i, i, 0], i)
      }
      landing(f.element, f.kind === 'pulse' ? ground(centre.x, centre.z, 0.35) : centre, wide * (f.kind === 'fall' ? 1.3 : 1), k, age, seed, calm ? 0 : detail * weight, power)
    }
    return visual
  }
  return { step, draw, release, follow: (fight: Battle, habitat: Habitat, animals: Troupe) => update(fight, habitat, animals) }
}
export const callOf = (u: Fighter) => species[kindOf(u)].call
