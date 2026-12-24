import * as T from 'three'
import { plan, type Observation, type VisualPlan } from './presentation'
import type { Battle, Cue, Fighter, Missile } from './battle'
import { chargeRatio } from './battle'
import type { Lights } from './temple'
import type { Brushes } from './light'
import { sizeFor, position, scale, colors } from './mages'
import { clamp, type Position } from './flight'
import { tau } from './sculpt'
import { stream } from './spell'

type Flare = Cue & { born: number }
const at = (p: Position) => position(p, p.y * scale)
export const tint = (u: Fighter) => (u.side === 'dawn' ? '#35e6ff' : '#ff4361')

export function enchant(b: Brushes, lights: Lights) {
  const dice = stream(99, 'motes')
  const particles = Array.from({ length: 210 }, () => ({
    a: dice.integer(1000) * 0.00628,
    dist: 4 + dice.integer(114) * 0.11,
    speed: 0.145 + dice.integer(100) * 0.004,
  }))
  const rot = new T.Quaternion(),
    euler = new T.Euler()
  const spin = (x: number, y: number, z: number) => rot.setFromEuler(euler.set(x, y, z))
  const p = new T.Vector3()
  function night(t: number, calm: boolean, detail: number) {
    for (const [i, { x, y, z, visible }] of lights.fires.entries()) {
      if (!visible) continue
      const wave = calm ? 0.5 : Math.sin(i + t * 6) * 0.26 + Math.cos(t * 12 + i) * 0.134
      b.shade(p.set(x, 0.054, z), 2.5)
      b.poolLight(p.set(x, 0.075, z), 5.8 + wave, '#ff7527', 0.51 + wave * 0.12)
      for (let k = 0; k < 3; k++) {
        const size = 1 - k * 0.23
        b.fire.put(
          p.set(x + 0.157 * Math.sin(k * 3.7), y + k * 0.02, z + 0.131 * Math.cos(k * 3.7)),
          spin(0, t + k, 0.14 * Math.cos(t * 8 + k)),
          size,
          (1 + wave) * size,
          size,
          k ? '#ff9936' : '#ff5720',
          k ? 3.6 : 2.2,
        )
      }
      b.dot(p.set(x, y + 0.36, z), 4.7 + wave, '#ff6816', 0.96)
      b.dot(p, 2.47 + wave, '#ffbe38', 1.46)
      for (let k = 0; k < Math.round(5 * detail); k++) {
        const a = t * 2 + i * 9 + k * 3,
          age = (t * 0.55 + 0.286 * k + 0.28 * i) % 1
        p.set(x + Math.sin(a) * 0.38, y + 0.75 + age * 1.39, z + Math.cos(a) * 0.24)
        b.dot(p, 0.084 + 0.21 * (1 - age), '#ff9b22', 2.4 * (1 - age))
      }
    }
    if (lights.star) {
      b.dot(p.set(0, 4.5, -15), 9, '#2355fb', 0.68)
      b.dot(p, 5, '#1acfff', 1.35)
      b.sparkle(p, 2.17, '#bfffff', 2)
    }
    for (const crown of lights.crowns) if (crown.visible) b.dot(p.copy(crown), 5, '#36dfff', 1.3)
    for (const s of [-1, 1]) {
      b.dot(p.set(s * 8.7, 2.96, -8.25), 6, '#a84fff', 0.43)
    }
    for (const [i, { a, dist, speed }] of particles.entries()) {
      if (i >= particles.length * detail) break
      const angle = a + t * 0.026
      const life = (a + t * speed * 0.32) % 1
      const power = Math.sin(life * Math.PI) ** 2
      p.set(Math.cos(angle) * dist, life * 5.4, Math.sin(angle) * dist)
      const hue = i % 3 ? '#ffd77a' : '#abdcff'
      b.dot(p, 0.16 * power + 0.04, hue, 2.5 * power)
      if (i % 6 === 0) b.sparkle(p, 0.258 * power, hue, 1.5)
    }
  }

  const queue: Flare[] = []
  const trails = new Map<number, T.Vector3[]>()
  let current: Battle | undefined
  function update(fight: Battle) {
    if (current === fight) return
    current = fight
    queue.length = 0
    trails.clear()
  }
  function step(fight: Battle) {
    update(fight)
    for (const cue of fight.events) queue.push({ ...cue, born: fight.frame })

    let expired = 0
    while (expired < queue.length && queue[expired].born < fight.frame - 44) expired++
    if (expired) queue.splice(0, expired)
    const live = new Set<number>()
    for (const m of fight.missiles) {
      live.add(m.id)
      const samples = trails.get(m.id) ?? [at(m.cast.origin)]
      samples.push(at(m))
      if (samples.length > 13) samples.shift()
      trails.set(m.id, samples)
    }
    for (const id of trails.keys()) if (!live.has(id)) trails.delete(id)
  }
  function castLight(u: Fighter, frame: number, t: number, visual: VisualPlan, selected: boolean) {
    if (u.hp <= 0) return
    const s = sizeFor(u),
      hue = tint(u),
      tone = colors(u.mage.spell[0].element)
    const dir = u.side === 'dawn' ? 1 : -1
    const charge = chargeRatio(u, frame)
    const base = position(u, 0.058)
    b.shade(base, 2.18 * s)
    b.marker(base, s * 1.87, hue, 0.94 + charge, t * 0.37 + u.wave)
    const weight = visual.matches(u.body.actor.id, u.plan[0].elements) ? 1 : 0.24
    const strength = visual.glow * weight
    if (selected) b.limits(base, 1.06 * s, '#ffe28b')
    b.poolLight(base, 3.33 * s, hue, (0.086 + charge * 0.44) * strength)
    if (charge > 0) b.seal(base, 2.44 * s, tone, charge * (0.4 + strength), -2 * t)
    // Idle shields live on the HUD. The foot ring leaves the silhouette clear.
    if (u.body.actor.read('Ward') || u.body.actor.read('Barrier')) b.ripple(base, 0.63 * s, '#86edff', 0.43)
    if (u.cursed > frame) b.marker(base, s * 2.7, '#db55ff', 1.4, -t)
    if (u.blessed > frame) b.ripple(position(u, 2.54 * s), 0.55 * s, '#ffcb52', 1.8)
    if (u.body.actor.readTagCount('State.Chill')) b.seal(base, 1.788 * s, '#43caff', 0.86, t)
    // Staff highlights, magic orbit and a thin light trail follow the hand.
    const stone = position(u, (1.816 + 0.038 * Math.sin(t * 3.3 + u.wave)) * s)
    const yaw = dir * 1.0 - 0.46 * Math.sin(u.heading)
    stone.x += (Math.sin(yaw) * 0.577 + dir * Math.cos(yaw) * 0.58) * s
    stone.z += (Math.cos(yaw) * 0.577 - dir * Math.sin(yaw) * 0.58) * s
    const release = clamp(1 - (frame - u.lastCast) / 14, 0, 1)
    stone.x += dir * (0.27 * release - 0.48 * charge) * s
    stone.y += (charge * 0.22 - release * 0.43) * s
    b.dot(stone, (1.32 + 1.4 * charge + release) * s, tone, (1.32 + charge) * strength)
    b.sparkle(
      stone,
      (0.584 + 0.16 * Math.sin(t * 3.12 + u.wave) + charge * 0.638) * s,
      '#fffdea',
      0.38 + strength,
    )
    if (!frame || charge > 0) {
      for (let i = 0; i < Math.round(8 * visual.particles * weight); i++) {
        const a = t * 2.6 + u.wave - i * 0.053
        p.set(
          stone.x + 0.386 * Math.sin(a) * s,
          stone.y + 0.237 * Math.cos(a * 2) * s,
          stone.z + 0.333 * Math.cos(a) * s,
        )
        b.dot(p, s * (0.28 - i * 0.024), tone, 2.38 - i * 0.249)
      }
    }
  }

  // The long axis of a spell is its actual velocity, including vertical
  // motion. A fused element colors the orbit around the original core.
  const forward = new T.Vector3(),
    side = new T.Vector3(),
    up = new T.Vector3(0, 1, 0)
  const q = new T.Quaternion(),
    next = new T.Vector3(),
    last = new T.Vector3()
  function accents(shot: Missile, core: T.Vector3, r: number, calm: boolean) {
    const [primary, secondary] = shot.cast.node.elements
    const hue = colors(primary)
    forward.copy(core).sub(at(shot.previous)).normalize()
    side.crossVectors(forward, up).normalize()
    const age = shot.age
    q.setFromUnitVectors(up, forward)
    if (primary === 'ice') {
      b.shard.put(core, q, r * 0.91, r * 2.67, r * 0.91, '#a2f8ff', 2.1)
      for (const s of [-1, 1]) {
        p.copy(core)
          .addScaledVector(forward, -1.42 * r)
          .addScaledVector(side, r * s)
        b.shard.put(p, q, r * 0.38, r * 1.65, r * 0.38, '#78cdff', 1.7)
      }
    } else if (primary === 'fire') {
      for (let i = 0; i < 7; i++) {
        const size = r * (0.87 - 0.102 * i)
        p.copy(core)
          .addScaledVector(forward, -r * i * 0.63)
          .addScaledVector(side, Math.sin(age * 0.48 + i) * r * 0.52)
        p.y += r * (0.08 * i + 0.42 * Math.sin(age * 0.5 + i))
        b.orbs.put(p, q, size, size * 1.74, size, i < 2 ? '#ffba2a' : '#ff4015', 1.74)
        b.dot(p, r * 4.24, '#ff4414', 0.8)
      }
    } else if (primary === 'bolt') {
      last.copy(core)
      for (let i = 1; i < 8; i++) {
        p.copy(core).addScaledVector(forward, -i * r * 0.84)
        p.y += Math.sin(i * 2.4 + age * 0.43) * r
        p.addScaledVector(side, r * Math.cos(age * 0.36 + i * 2.4))
        b.stroke(last, p, 0.034, '#ffe24c', 1.9)
        last.copy(p)
      }
    } else if (primary === 'light') {
      b.sparkle(core, r * 5.25, '#ffe9ad', 1.82)
      b.ripple(core, r * 1.45, '#ffdf73', 1.46, true)
    } else if (primary === 'gravity') {
      b.orbs.put(core, q, r * 0.85, r * 0.85, r * 0.85, '#2c1453')
      b.ripple(core, r * 1.75, hue, 1.7)
    }
    if (calm) return
    for (let i = 0; i < 6; i++) {
      const a = age * 0.24 + (tau * i) / 6
      p.copy(core).addScaledVector(side, r * Math.cos(a) * 1.65)
      p.y += Math.sin(a) * r * 1.52
      const color = secondary ? colors(secondary) : hue
      if (primary === 'wind') {
        next
          .copy(core)
          .addScaledVector(forward, -2.3 * r)
          .addScaledVector(side, r * Math.cos(a + 1.4) * 1.23)
        next.y += Math.sin(a + 1.4) * r * 1.13
        b.stroke(p, next, 0.027, color, 1.96)
      }
      if (primary === 'venom' || secondary) {
        const s = (0.27 + 0.061 * Math.sin(age + i)) * r
        b.motes.put(p, q, s, s, s, color, 2.55)
      }
      b.dot(p, 0.37, color, 1.4)
    }
  }

  function draw(fight: Battle, t: number, calm: boolean, after: number, observation: Observation) {
    update(fight)
    const visual = plan(
      observation,
      {
        missiles: fight.missiles.length,
        fields: fight.fields.length,
        zones: fight.zones.length,
        cues: queue.length,
      },
      calm,
    )
    const { matches, glow: light, particles: detail, analysis, cinematic } = visual
    night(t, calm, detail)
    for (const u of fight.fighters)
      castLight(
        u,
        fight.frame + after,
        t,
        visual,
        observation.mode === 'focus' && u.body.actor.id === observation.actor,
      )
    if (after >= 42) return visual
    const fade = Math.max(0, 1 - after / 23)
    const glow = light * fade
    const busy = visual.density > 0.22 && observation.adaptive
    const seen = new Set<string>()
    function first(kind: string, at: Position) {
      if (!busy) return true
      const id = kind + '/' + Math.round(at.x / 55) + '/' + Math.round(at.z / 55)
      if (seen.has(id)) return false
      seen.add(id)
      return true
    }
    if (fade > 0)
      for (const u of fight.fighters) {
        if (!u.skillEnd || !u.hp) continue
        const from = position(u, 0.07),
          charge = chargeRatio(u, fight.frame)
        const meteor = u.mage.skill === 'meteor'
        const major = matches(u.body.actor.id, u.plan[0].elements) ? 1 : 0.32
        const hue = meteor ? '#ff9c45' : '#b1ffe8'
        b.marker(from, 3.15, hue, major * (0.45 + charge), t)
        if (meteor) {
          const v = fight.fighters[u.locked]
          if (!v) continue
          const mark = position(v, 0.08)
          b.limits(mark, 4.15, tint(u))
          b.seal(mark, 8.28, hue, major * (0.18 + charge * 0.36), -t * 0.27)
          b.ripple(mark, 4.15, hue, 0.3 + charge * 0.55)
          const left = (u.skillEnd - fight.frame) / 60
          const height = 8 * Math.min(1, left / 0.85) ** 1.7
          const rock = position(v, height + 0.48)
          rock.x += height * (u.side === 'dawn' ? -0.28 : 0.28)
          const size = 0.22 + charge * 0.86
          b.orbs.put(rock, spin(t, 0, 0), size, size, size, '#ff712e', 2)
          b.dot(rock, size * 7, hue, glow * major * 1.6)
          for (let i = 0; i < Math.round(7 * detail); i++) {
            const a = (i * tau) / 7 + t
            p.set(rock.x + size * Math.sin(a), rock.y + 0.7 * size, rock.z + size * Math.cos(a))
            b.fire.put(p, spin(0, a, 0), size, size * 1.67, size, hue, 1.5)
          }
        }
      }
    if (fade > 0)
      for (const z of fight.zones) {
        const k = z.kind,
          center = position(z.center, 0.074),
          r = z.radius * scale
        const strength =
          Math.min(1, (z.end - fight.frame) / 20) *
          (busy ? 0.47 : 0.82) *
          (matches(z.owner.body.actor.id, z.owner.plan[0].elements) ? 1 : 0.28)
        const c =
          k === 'spring' || k === 'channel'
            ? '#62ffb0'
            : k === 'freeze'
              ? '#63cfff'
              : k === 'well' || k === 'hush' || k === 'trap'
                ? '#b679ff'
                : tint(z.owner)
        if (z.pair) {
          const [a, d] = z.pair.map((f) => position(f, 1.28))
          b.stroke(a, d, 0.035, c, 1.6 * strength)
          for (let i = 0; i < Math.round(9 * detail); i++)
            b.dot(p.lerpVectors(a, d, (i / 9 + t * 0.32) % 1), 0.54, c, strength)
        } else if (k === 'golem') {
          const size = z.small ? 0.53 : 1
          b.shade(center, 2.14 * size)
          for (const [x, y, w, h] of [
            [0, 1, 0.7, 0.81],
            [0, 1.91, 0.45, 0.46],
            [-0.8, 1, 0.29, 0.63],
            [0.8, 1, 0.29, 0.63],
            [-0.34, 0.35, 0.28, 0.42],
            [0.34, 0.35, 0.28, 0.42],
          ]) {
            p.set(center.x + x * size, y * size, center.z)
            b.orbs.put(p, spin(0, t * 0.25, 0), w * size, h * size, w * size, '#446786', 0.86)
            b.ripple(p, w * size, c, 0.47, true)
          }
          b.sparkle(p.set(center.x, 1.87 * size, center.z + size * 0.44), size * 0.8, c, 2)
        } else if (['aegis', 'gate', 'fork', 'storm', 'portal', 'mirror', 'reverse', 'pillar'].includes(k)) {
          const a = center.clone(),
            d = center.clone()
          a.z -= r
          d.z += r
          const hue = k === 'portal' ? '#be80ff' : k === 'gate' ? '#ffcf6b' : c
          for (const end of [a, d]) {
            b.seal(end, 1.34, hue, strength, t)
            b.shard.put(p.copy(end).setY(1.29), spin(0, t, 0), 0.16, 1.3, 0.16, hue, 1.06)
            b.sparkle(p.copy(end).setY(2.56), 0.64, hue, 2)
          }
          for (let i = 0; i < 4; i++) {
            a.y = d.y = 0.26 + 0.64 * i
            b.stroke(a, d, 0.022, hue, strength * (i === 0 || i === 3 ? 1.4 : 0.4))
          }
          for (let i = 0; i < Math.round(13 * detail); i++) {
            p.lerpVectors(a, d, i / 12)
            p.y = 1.25 + 0.47 * Math.sin(t * 2 + i)
            b.dot(p, 1.31, hue, 0.47 * strength)
          }
          if (z.exit) b.ripple(at(z.exit), 1.5, hue, 1.5, true)
        } else if (r > 0) {
          b.limits(center, r, tint(z.owner))
          b.seal(center, 2 * r, c, 0.3 * strength, t * 0.17)
          b.poolLight(center, r * 2.5, c, 0.21 * strength)
          for (let i = 0; i < Math.round(10 * detail); i++) {
            const a = t * 0.33 + (i * tau) / 10
            b.sparkle(
              p.set(center.x + r * Math.cos(a), 0.38 + 0.3 * Math.sin(i + t), center.z + r * Math.sin(a)),
              0.39,
              c,
              strength,
            )
          }
        }
      }
    if (fade > 0)
      for (const field of fight.fields) {
        const { cast, center, radius, end } = field
        const emphasis = matches(cast.source.body.actor.id, cast.node.elements) ? 1 : 0.24
        b.limits(position(center, 0.08), radius * scale, tint(cast.source), 0.68 + 0.32 * emphasis)
        if (!first('field', center)) continue
        const hue = colors(cast.node.elements[0]),
          spot = position(center, 0.074),
          r = radius * scale
        const k = clamp((fight.frame + 60 - end) / 12, 0.13, 1)
        b.seal(spot, r * 2 * k, hue, 0.68 * Math.sqrt(glow) * emphasis, -t * 0.96)
        b.poolLight(spot, r * 2.94 * k, hue, 0.28 * glow * emphasis)
        for (let i = 0; i < Math.round(10 * detail * emphasis); i++) {
          const a = t * 0.94 + (tau * i) / 10
          p.set(
            spot.x + r * 0.88 * Math.sin(a) * k,
            (t * 1.28 + i * 0.32) % 1,
            spot.z + r * 0.88 * Math.cos(a) * k,
          )
          b.sparkle(p, 0.192, hue, 1.5 * detail)
        }
      }
    if (fade > 0)
      for (const shot of fight.missiles) {
        const { source, node } = shot.cast
        const hue = colors(node.elements[0])
        const marked = matches(source.body.actor.id, node.elements)
        const core = at(shot)
        const base = clamp(shot.radius * scale * 0.82, 0.16, 0.32)
        const radius = base * (0.78 + 0.14 * clamp((node.power * shot.cast.ratio) / 15, 0, 2)) * fade
        forward.copy(core).sub(at(shot.previous))
        if (forward.lengthSq() < 0.000001) forward.set(Math.cos(shot.heading), 0, Math.sin(shot.heading))
        q.setFromUnitVectors(up, forward.normalize())
        b[source.side].put(core, q, radius, hue, marked ? 1.19 : 0.16)
        if (!marked) continue
        const path = trails.get(shot.id)
        if (path && visual.trail > 0) {
          const start = Math.max(1, path.length - visual.trail)
          for (let i = start; i < path.length; i++) {
            const d = (i - start + 1) / (path.length - start)
            b.stroke(path[i - 1], path[i], 0.31 * radius * d, hue, 0.62 * d)
            if (detail > 0.25) b.dot(path[i], radius * 2.8 * d, hue, 0.62 * d * glow)
          }
        }
        if (detail > 0.15 && first('orb', shot)) {
          b.dot(core, radius * 6.6, hue, 1.12 * glow)
          b.sparkle(core, radius * 1.84, '#fff4cf', detail)
          if (cinematic && detail > 0.65) accents(shot, core, radius * 0.75, calm)
          if (node.form === 'orb') b.ripple(core, radius * 1.22, hue, detail, true)
        }
      }
    const recent = queue.filter((f) => fight.frame + after - f.born < lifetime(f)).reverse()
    function lifetime(f: Flare) {
      return f.kind === 'fall'
        ? 42
        : f.kind === 'link' && analysis
          ? 38
          : f.kind === 'beam'
            ? 17
            : f.ward === 'break'
              ? 18
              : f.ward
                ? 12
                : busy
                  ? 12
                  : 23
    }
    for (const f of visual.cues(recent)) {
      const age = fight.frame + after - f.born,
        hue = colors(f.element)
      const marked = matches(f.source, f.elements)
      const center = at(f.to)
      const left = 1 - age / lifetime(f)
      const weight = marked ? 1 : 0.21
      if (f.ward) {
        if (!first(f.ward + f.unit, f.to)) continue
        const c = '#87efff'
        const flash = left * visual.intensity('shield') * (marked ? 1 : 0.54)
        if (f.ward === 'absorb') {
          // Project the incoming segment onto the near side of the ward.
          const dir = at(f.from).sub(center).setY(0).normalize()
          center.addScaledVector(dir, 0.86)
          b.ripple(center, 0.18 + (1 - left) * 0.49, c, flash * 1.65, true)
          b.sparkle(center, 0.9 * left, c, flash)
        } else if (f.ward === 'apply') {
          b.ripple(center, 0.68 + 0.39 * (1 - left), c, flash, true)
        } else {
          for (let i = 0; i < (calm ? 3 : 7); i++) {
            const a = (i * tau) / 7,
              r = 0.67 + (1 - left) * 0.8
            p.set(
              center.x + Math.cos(a) * r,
              center.y + Math.sin(a * 2) * r + left - 0.52,
              center.z + Math.sin(a) * r,
            )
            b.shard.put(p, spin(i, a, left * 3), 0.092 * left, 0.31 * left, 0.075 * left, c, flash * 2)
          }
        }
        continue
      }
      if (f.kind === 'split') {
        if (marked && first('split', f.to)) b.sparkle(center, 1.55 * left, hue, left * 1.7)
        continue
      }
      if (!first(f.kind + (marked ? '*' : ''), f.to) && !(analysis && f.kind === 'link')) continue
      const intensity =
        left *
        weight *
        visual.intensity(
          f.kind === 'link' || f.kind === 'beam'
            ? 'link'
            : f.kind === 'skill' || f.kind === 'fall'
              ? 'skill'
              : 'impact',
        )
      if (f.kind === 'beam' || f.kind === 'link') {
        const a = at(f.from),
          bolt = f.kind === 'link' || f.element === 'bolt'
        const w = f.kind === 'beam' ? 0.082 : 0.047
        const parts = bolt ? (busy ? 6 : 13) : 1
        let last = a
        for (let i = 1; i <= parts; i++) {
          const end = a.clone().lerp(center, i / parts)
          if (i !== parts) {
            end.y += Math.sin(53 * i + age) * 0.18
            end.z += Math.cos(i * 14 + age) * 0.118
          }
          const c = hue
          b.stroke(last, end, w * intensity, '#fffbef', 2.2 * intensity)
          b.stroke(last, end, w * 2.04 * intensity, c, 0.92 * intensity)
          if (!busy && marked) b.stroke(last, end, w * 3.09 * left, c, 0.24 * left)
          last = end
        }
        if (marked)
          for (let i = 0; i < Math.round(18 * detail); i++)
            b.dot(p.lerpVectors(a, center, i / 18), 1.632, hue, 0.42 * left * glow)
        continue
      }
      if (f.kind === 'cast') {
        b.dot(center, 1.8 * left, hue, intensity * glow)
        continue
      }
      const c =
        f.kind === 'ward' ? '#69eaff' : f.kind === 'clash' ? '#e8f7ff' : f.kind === 'heal' ? '#53ffbc' : hue
      const blast = f.kind === 'burst' || f.kind === 'pulse'
      const r = blast ? f.amount * scale : f.kind === 'fall' ? 1.738 : 0.786
      const size = r * (1 - left ** 3) + 0.033
      const ground = p.set(center.x, 0.072, center.z)
      b.poolLight(ground, r * 3.33, c, 0.52 * intensity * glow)
      if (blast || f.kind === 'fall') b.ripple(ground, size, c, 1.05 * intensity)
      else b.ripple(center, size, c, 0.63 * intensity, true)
      b.dot(center, 1.787 + r * intensity, c, intensity * 1.4 * glow)
      if (f.kind === 'hit' || f.kind === 'fall')
        b.sparkle(center, 1.77 * intensity, '#fff0c5', 2.2 * intensity)
      if (calm) continue
      const count = Math.round((f.kind === 'fall' ? 22 : 8) * detail * weight)
      for (let i = 0; i < count; i++) {
        const a = (tau * i) / count + f.born,
          rate = 0.28 + 0.832 * Math.abs(Math.sin(i + f.born))
        p.copy(center)
        p.x += Math.sin(a) * size * rate
        p.z += Math.cos(a) * size * rate
        p.y += age * 0.117 * rate - age * age * 0.0034
        if (p.y < 0) continue
        b.shard.put(p, spin(i, a, age * 0.17), 0.042 * left, 0.17 * left, 0.046 * left, c, 2.45 * left)
      }
    }
    return visual
  }
  return { step, draw }
}
