import type { Fighter, Missile, Cue, Meter } from './battle'
import { skills, passives, casting, shieldRules, type Skill, type Passive } from './grimoire'
import { distance2, nearest, place, angleTo, contact, type Point, type Position } from './flight'
import { hz } from './gas'
import type { Animal } from './cards'

export type Zone = {
  id: number
  kind: Skill
  owner: Fighter
  center: Position
  end: number
  born: number
  radius: number
  hp: number
  stored: number
  small: boolean
  pair?: Fighter[]
  exit?: Position
}
export function state(animal: Animal, first: number) {
  return {
    profile: casting(animal),
    first,
    attacks: 0,
    nextAttack: 0,
    skillReady: first + hz,
    passiveReady: 0,
    started: 0,
    wind: 0,
    skillEnd: 0,
    locked: -1,
    interrupted: 0,
    interruptedBy: -1,
    stun: 0,
    silence: 0,
    channel: 0,
    blessed: 0,
    morphed: 0,
    fast: 0,
    hidden: 0,
    cursed: 0,
    curseBy: -1,
    saved: [] as (Point & { hp: number })[],
    revived: false,
    blocked: 0,
    warded: 0,
    received: 0,
    recharged: 0,
    shattered: -999,
    lastBlock: -999,
    manaGiven: 0,
    notice: '',
    noticeEnd: 0,
  }
}
type Options = {
  fighters: Fighter[]
  events: Cue[]
  enemies: (u: Fighter) => Fighter[]
  friends: (u: Fighter) => Fighter[]
  copy: (from: Fighter, to: Fighter) => void
}
const living = (f: Fighter) => f.hp > 0
const sign = (u: Fighter) => (u.side === 'dawn' ? 1 : -1)
const close = (p: Point, q: Point, r: number) => distance2(p, q) <= r * r
export function rites({ fighters, events, enemies, friends, copy }: Options) {
  let frame = 0,
    seq = 0
  const zones: Zone[] = []
  const counters: { target: Fighter; at: number; owner: Fighter; start: number }[] = []
  const meter = (u: Fighter, passive = false) => u.meters[u.plan.length + Number(passive)]
  function add(u: Fighter, m: Meter, k: keyof Meter, n: number) {
    m[k] += n
    u.stats[k] += n
  }
  function notice(u: Fighter, name: string) {
    u.notice = name
    u.noticeEnd = frame + 65
  }
  function cue(
    u: Fighter,
    v: Fighter,
    kind: Cue['kind'],
    amount = 0,
    from = place(u),
    to = place(v),
    ward?: Cue['ward'],
    elements: Cue['elements'] = [u.animal.spell[0].element],
  ) {
    events.push({
      kind,
      amount,
      unit: v.body.actor.id,
      source: u.body.actor.id,
      element: elements[0],
      elements,
      from,
      to,
      ward,
    })
  }
  // One recipient budget across all casters, split shots and reactions.
  // Only the amount that fits consumes it. Natural regeneration is separate.
  function remaining(v: Fighter) {
    return shieldRules.supportLimit - v.received
  }
  function protect(source: Fighter, v: Fighter, n: number, layer: 'Ward' | 'Barrier', natural = false) {
    const amount = natural ? n : Math.min(n, remaining(v))
    if (amount <= 0) return 0
    const before = v.body.actor.read(layer)
    if (layer === 'Barrier') v.body.guard(amount)
    else v.body.ward(amount)
    const gain = v.body.actor.read(layer) - before
    if (!natural) {
      v.received += gain
      source.warded += gain
    }
    if (gain) cue(source, v, 'ward', gain, undefined, undefined, 'apply')
    return gain
  }
  const grant = (u: Fighter, n: number, source = u) => protect(source, u, n, 'Barrier')
  const refill = (u: Fighter, v: Fighter, n: number) => protect(u, v, n, 'Ward')
  function supply(u: Fighter, v: Fighter, n: number) {
    const before = v.body.actor.read('Mana')
    v.body.mana(n)
    u.manaGiven += v.body.actor.read('Mana') - before
    cue(u, v, 'link')
  }
  function react(u: Fighter, key: Passive) {
    if (!living(u) || u.animal.passive !== key || frame < u.passiveReady) return false
    const p = passives[key]
    u.passiveReady = frame + p.rest * hz
    add(u, meter(u, true), 'activations', 1)
    notice(u, p.title)
    cue(u, u, 'ward')
    return true
  }
  function clean(v: Fighter) {
    v.cursed = v.silence = 0
    v.curseBy = -1
  }
  function purify(v: Fighter) {
    if (friends(v).some((f) => react(f, 'cleanse'))) clean(v)
  }
  function heal(u: Fighter, v: Fighter, n: number, m = meter(u)) {
    if (!living(v) || n <= 0) return
    if (v.cursed > frame && v.curseBy >= 0) {
      deal(fighters[v.curseBy], v, n * 0.5)
      return
    }
    const actual = u.body.heal(
      v.body.actor,
      Math.round(n * (v.animal.pact === 'burn' && u !== v ? 0.5 : 1)),
    )
    if (actual) {
      v.hp += actual
      add(u, m, 'healing', actual)
      cue(u, v, 'heal', actual)
    }
  }
  function restore(v: Fighter, amount: number) {
    v.hp = Math.min(amount, v.maxHp)
    v.body.life(v.hp)
    cue(v, v, 'heal', v.hp)
  }
  // Only a primary hit can create a shared hit or a retaliation.
  function deal(
    u: Fighter,
    v: Fighter,
    raw: number,
    m = meter(u),
    primary = false,
    node = 0,
    impact?: { incoming: Position; elements: Cue['elements'] },
  ): number {
    if (!living(v) || raw <= 0) return 0
    let n = Math.round(raw)
    if (primary) {
      const link = zones.find((z) => z.pair?.includes(v) && z.end > frame)
      const other = link?.pair?.find((f) => f !== v && living(f))
      if (other && link) {
        const shared = Math.floor(n * 0.35)
        if (link.kind === 'bond') n -= shared
        deal(
          link.kind === 'bond' ? u : link.owner,
          other,
          shared,
          link.kind === 'bond' ? m : meter(link.owner),
        )
      }
    }
    if (!living(v)) return 0
    if (v.animal.pact === 'armor') {
      const absorbed = Math.min(Math.floor(n * 0.7), v.body.actor.read('Mana'))
      v.body.mana(-absorbed)
      n -= absorbed
    }
    const before = v.body.actor.read('Barrier'),
      personal = v.body.actor.read('Ward')
    const actual = u.body.strike(v.body.actor, n, node)
    const lost = personal - v.body.actor.read('Ward')
    const block = before - v.body.actor.read('Barrier') + lost
    if (block) {
      v.blocked += block
      v.lastBlock = frame
      cue(u, v, 'ward', block, impact?.incoming, undefined, 'absorb', impact?.elements)
      if (lost === personal && personal > 0) {
        v.shattered = frame
        cue(u, v, 'clash', 0, impact?.incoming, undefined, 'break', impact?.elements)
        notice(v, '보호막 파괴')
      }
    }
    v.hp -= actual
    v.lastHit = frame
    if (actual) {
      add(u, m, 'damage', actual)
      cue(u, v, 'hit', actual, impact?.incoming, undefined, undefined, impact?.elements)
    }
    if (!v.hp) {
      const rewind = friends(v).find((f) => react(f, 'rewind'))
      if (rewind) {
        const past = v.saved[0]
        v.x = past?.x ?? v.x
        v.z = past?.z ?? v.z
        restore(v, past?.hp ?? v.maxHp)
      } else if (v.animal.pact === 'immortal' && !v.revived) {
        v.revived = true
        restore(v, Math.ceil(v.maxHp * 0.4))
        notice(v, '다시 일어남')
      } else {
        v.fallen = frame
        v.skillEnd = v.release = v.channel = 0
        add(u, m, 'kills', 1)
        cue(u, v, 'fall')
        if (v.cursed > frame) {
          const next = nearest(v, friends(v), living)
          if (next) {
            next.cursed = v.cursed
            next.curseBy = v.curseBy
            purify(next)
          }
        }
        for (const ally of friends(v))
          if (react(ally, 'bloom')) for (const a of friends(v)) heal(ally, a, 13, meter(ally, true))
      }
      return actual
    }
    const shattered = personal > 0 && lost === personal
    if (shattered) {
      const helper = remaining(v) > 0 && friends(v).find((f) => react(f, 'recharge'))
      if (helper) refill(helper, v, 12)
      if (react(v, 'shatter')) {
        v.body.mana(8)
        deal(v, u, 14, meter(v, true))
      }
    }
    if (!primary) return actual
    if (shattered || (before && !v.body.actor.read('Barrier'))) {
      for (const f of friends(v))
        if (react(f, 'mercy'))
          for (const a of friends(v)) if (close(v, a, 180)) heal(f, a, 10, meter(f, true))
    }
    if (actual) {
      if (v.hp * 2 < v.maxHp && remaining(v) > 0) {
        const helper = friends(v).find((f) => react(f, 'shelter'))
        if (helper) grant(v, 18, helper)
      }
      if (react(v, 'spite')) deal(v, u, 7, meter(v, true))
    }
    return actual
  }
  function target(u: Fighter) {
    const aim = skills[u.animal.skill].aim
    const foes = enemies(u).filter(living)
    if (aim === 'self' || aim === 'front') return u
    if (aim === 'ally' || aim === 'weak') {
      const allies = friends(u).filter((v) => aim === 'weak' || u !== v)
      return allies.sort((a, b) => a.hp / a.maxHp - b.hp / b.maxHp)[0]
    }
    if (aim === 'caster')
      return foes.find((f) => f.skillEnd > frame) || foes.find((f) => f.release > frame) || foes[0]
    if (aim === 'cluster') {
      const count = (t: Fighter) => foes.filter((f) => close(t, f, 140)).length
      return foes.sort((a, b) => count(b) - count(a))[0]
    }
    return nearest(u, foes, living)
  }
  function zone(u: Fighter, center: Position, small = false) {
    const kind = u.animal.skill,
      s = skills[kind]
    const z: Zone = {
      kind,
      id: ++seq,
      owner: u,
      center,
      born: frame,
      end: frame + hz * s.life,
      radius: small ? 24 : s.radius,
      hp: kind === 'aegis' ? 65 : small ? 13 : 40,
      stored: 0,
      small,
    }
    zones.push(z)
    return z
  }
  function interrupt(v: Fighter, owner: Fighter) {
    if (!v.skillEnd && !v.release && v.channel <= frame) return
    v.skillEnd = v.release = v.channel = 0
    v.interrupted++
    v.interruptedBy = owner.body.actor.id
    v.skillReady = Math.max(frame + 120, v.skillReady)
    notice(v, '충전 중단')
    cue(v, v, 'clash')
  }
  function curse(u: Fighter, v: Fighter, end: number) {
    v.cursed = end
    v.curseBy = fighters.indexOf(u)
    purify(v)
  }
  function hush(v: Fighter, owner: Fighter) {
    v.silence = frame + 32
    purify(v)
    if (v.silence > frame) interrupt(v, owner)
  }
  function begin(u: Fighter, wind: number) {
    u.started = frame
    u.wind = wind
    if (wind < 65) return
    if (remaining(u) > 0)
      for (const f of friends(u))
        if (f !== u && react(f, 'guardian')) {
          grant(u, 24, f)
          cue(f, u, 'link')
          break
        }
    for (const f of enemies(u))
      if (react(f, 'counter')) {
        counters.push({ target: u, at: frame + 30, owner: f, start: frame })
        break
      }
  }
  function aimSkill(u: Fighter) {
    if (
      frame < u.skillReady ||
      u.release ||
      u.skillEnd ||
      u.channel > frame ||
      u.silence > frame ||
      u.stun > frame
    )
      return
    const s = skills[u.animal.skill]
    if (u.body.actor.read('Mana') < s.cost) return
    const v = target(u)
    if (!v) return
    if (u.animal.skill === 'dome' && !friends(u).some((f) => remaining(f) > 0 && close(f, u, s.radius)))
      return
    if (s.aim === 'weak' && u.animal.skill !== 'bless' && v.hp === v.maxHp) return
    u.locked = fighters.indexOf(v)
    u.body.mana(-s.cost)
    const wind = Math.ceil(s.wind * hz * (u.fast > frame ? 0.68 : 1))
    u.skillEnd = frame + wind
    begin(u, wind)
  }
  function releaseSkill(u: Fighter) {
    const key = u.animal.skill,
      s = skills[key]
    const v = fighters[u.locked] && living(fighters[u.locked]) ? fighters[u.locked] : target(u)
    u.skillEnd = 0
    u.skillReady = frame + s.rest * hz
    if (!v) return
    if (u.cursed > frame && u.curseBy >= 0) deal(fighters[u.curseBy], u, 13)
    if (!living(u)) return
    add(u, meter(u), 'activations', 1)
    u.lastCast = frame
    notice(u, s.title)
    cue(u, v, 'skill', s.radius)
    const center = place(v, 1)
    if (s.aim === 'front') center.x = sign(u) * Math.min(-22, sign(u) * u.x + 105)
    const end = frame + s.life * hz
    switch (key) {
      case 'meteor': {
        cue(u, v, 'burst', s.radius)
        for (const f of enemies(u))
          if (living(f) && close(f, center, s.radius)) {
            deal(u, f, 42 + u.animal.stats.power, meter(u), true)
            f.drift.x += sign(u) * 4
            f.drift.z += (f.z - center.z) * 0.04
          }
        break
      }
      case 'dome':
        for (const f of friends(u))
          if (close(u, f, s.radius)) {
            const added = refill(u, f, 15)
            if (added < 15) grant(f, 15 - added, u)
          }
        break
      case 'purify':
        clean(v)
        heal(u, v, 36)
        break
      case 'curse':
        curse(u, v, end)
        break
      case 'bless':
      case 'morph': {
        const thief = enemies(v).find((f) => react(f, 'theft'))
        const dest = thief ?? v
        if (key === 'bless') {
          dest.blessed = end
          grant(dest, 20, thief ?? u)
        } else dest.morphed = end
        break
      }
      case 'bond':
      case 'tether': {
        const second = key === 'bond' ? u : nearest(v, enemies(u), (f) => living(f) && f !== v)
        if (second) zone(u, center).pair = [v, second]
        else deal(u, v, 12)
        break
      }
      default: {
        const z = zone(u, center)
        if (key === 'channel') u.channel = end
        if (key === 'portal') z.exit = { x: sign(u) * 378, y: 30, z: 0 }
      }
    }
  }
  function assist(u: Fighter) {
    const group = friends(u),
      key = u.animal.skill
    if (group.length < 2) return false
    if (key === 'dome') {
      const allies = group.filter((a) => a !== u && remaining(a) > 0)
      if (!allies.length) return false
      const shield = (f: Fighter) => f.body.actor.read('Ward') + f.body.actor.read('Barrier')
      const v = allies.sort((a, b) => shield(a) - shield(b))[0]
      const amount = Math.min(22, Math.round(u.plan[0].power * u.profile.power))
      const gain = refill(u, v, amount)
      if (gain < amount) grant(v, amount - gain, u)
      cue(u, v, 'link')
    } else if (key === 'spring' || key === 'purify' || key === 'channel') {
      const weak = group.sort((a, b) => a.hp / a.maxHp - b.hp / b.maxHp)[0]
      if (weak.hp / weak.maxHp >= 0.55) return false
      heal(u, weak, Math.min(30, u.plan[0].power * u.profile.power), u.meters[0])
      cue(u, weak, 'link')
    } else return false
    add(u, u.meters[0], 'activations', 1)
    return true
  }
  function castEvent(u: Fighter) {
    if (u.cursed > frame && u.curseBy >= 0) deal(fighters[u.curseBy], u, 13)
    if (!living(u)) return
    for (const f of friends(u)) {
      if (f !== u && f.body.actor.read('Mana') === f.body.actor.read('Reservoir') && react(f, 'copy')) {
        copy(u, f)
        break
      }
    }
    const ally = friends(u)
      .filter((a) => a !== u)
      .sort((a, b) => a.body.actor.read('Mana') - b.body.actor.read('Mana'))[0]
    if (ally && ally.body.actor.read('Mana') < ally.body.actor.read('Reservoir') && react(u, 'battery'))
      supply(u, ally, 10)
  }
  function tick(now: number) {
    frame = now
    for (const u of fighters)
      if (living(u)) {
        if (frame % hz === 0 && frame - u.lastHit >= shieldRules.wait * hz) {
          const left = u.body.actor.read('WardLimit') - u.recharged
          if (left > 0 && u.body.actor.read('Ward') < u.body.actor.read('WardLimit'))
            u.recharged += protect(u, u, Math.min(shieldRules.recovery, left), 'Ward', true)
        }
        if (frame % 15 === 1) {
          u.saved.push({ x: u.x, z: u.z, hp: u.hp })
          if (u.saved.length > 9) u.saved.shift()
        }
        if (u.animal.pact === 'frenzy' && frame % hz === 0) payLife(u, 0.02)
      }
    for (let i = counters.length - 1; i >= 0; i--) {
      const c = counters[i]
      if (c.at > frame) continue
      if (living(c.owner) && living(c.target) && c.target.started === c.start) {
        hush(c.target, c.owner)
        cue(c.owner, c.target, 'link')
      }
      counters.splice(i, 1)
    }
    for (let i = zones.length - 1; i >= 0; i--) {
      const z = zones[i],
        u = z.owner,
        k = z.kind
      const age = frame - z.born,
        pulse = age % hz === 1
      if (
        !pulse &&
        z.end > frame &&
        z.hp > 0 &&
        !z.pair &&
        !['channel', 'hasteAura', 'mist', 'well', 'hush', 'trap'].includes(k)
      )
        continue
      const allies = friends(u),
        foes = enemies(u).filter(living)
      const inside = (v: Fighter) => close(z.center, v, z.radius)
      if (k === 'hasteAura' || k === 'channel' || k === 'mist') {
        if (!living(u) || (k === 'channel' && u.channel <= frame)) z.end = frame
        z.center = place(u, 1)
      }
      if (z.pair?.some((f) => !living(f))) z.end = frame
      if (z.end <= frame || z.hp <= 0) {
        zones.splice(i, 1)
        if (k === 'golem' && !z.small && z.hp <= 0)
          for (const d of [-1, 1]) zone(u, { ...z.center, z: z.center.z + 36 * d }, true)
        if ((k === 'aegis' && z.stored) || z.pair) {
          const origin = z.pair ? place(z.pair[0]) : z.center
          cue(u, u, 'burst', 125, origin, origin)
          if (k === 'aegis') {
            const v = nearest(origin, foes, living)
            if (v) {
              cue(u, v, 'link', 0, origin)
              deal(u, v, Math.min(32, z.stored * 0.45))
            }
          } else if (z.pair) {
            for (const end of z.pair) {
              const point = place(end)
              if (end === z.pair[1]) cue(u, u, 'burst', 125, point, point)
              for (const v of foes) if (close(point, v, 125)) deal(u, v, 8)
            }
          }
        }
        continue
      }
      if (k === 'hasteAura' || k === 'mist')
        for (const v of allies.filter(inside)) {
          if (k === 'hasteAura') v.fast = frame + 2
          else v.hidden = frame + 2
        }
      if (k === 'well')
        for (const v of foes.filter(inside)) {
          v.drift.x += (z.center.x - v.x) * 0.004
          v.drift.z += (z.center.z - v.z) * 0.004
        }
      if (k === 'hush' && age % 30 === 1) for (const v of foes.filter(inside)) hush(v, u)
      if (k === 'trap' && age >= 45 && foes.some(inside)) {
        for (const v of foes.filter(inside)) {
          v.stun = frame + 65
          interrupt(v, u)
          deal(u, v, 15)
        }
        cue(u, u, 'burst', z.radius, z.center, z.center)
        z.end = frame
      }
      if (!pulse) continue
      if (k === 'channel') {
        if (u.body.actor.read('Mana') < 3) {
          u.channel = z.end = frame
          continue
        }
        u.body.mana(-3)
        for (const v of allies.filter(inside))
          if (v !== u) {
            supply(u, v, 6)
            grant(v, 5, u)
          }
      }
      if (k === 'spring')
        for (const v of allies.filter(inside)) {
          clean(v)
          heal(u, v, 6)
        }
      if (k === 'weather') {
        const v =
          foes.find((f) => f.body.actor.readTagCount('State.Charge')) ??
          foes[((age - 1) / hz) % foes.length]
        if (v) {
          cue(u, v, 'link', 0, place(v, 300))
          deal(u, v, 10)
        }
      }
      if (k === 'golem') {
        const v = nearest(z.center, foes, living)
        if (v) {
          cue(u, v, 'beam', 0, { ...z.center, y: 35 })
          deal(u, v, z.small ? 3 : 7)
        }
      }
      if (k === 'pillar')
        for (const v of foes)
          if (Math.abs(v.x - z.center.x) < 62 && Math.abs(v.z - z.center.z) < z.radius) deal(u, v, 9)
      if (z.pair) {
        const [a, b] = z.pair
        for (const v of foes)
          if (v !== a && v !== b && Number.isFinite(contact(place(a), place(b), v, v.radius, 90))) {
            u.body.mark(v.body.actor, 'State.Charge')
            deal(u, v, 6)
          }
      }
      if (k === 'bond' && z.pair) {
        const [a, b] = z.pair
        if (b.body.actor.read('Mana') >= 4) {
          b.body.mana(-4)
          supply(b, a, 4)
        }
      }
    }
  }
  function payLife(u: Fighter, fraction: number) {
    u.hp = Math.max(1, u.hp - Math.ceil(u.maxHp * fraction))
    u.body.life(u.hp)
  }
  function intercept(m: Missile, split: (v: Missile) => void) {
    let stopped = false
    function turn(owner?: Fighter) {
      m.heading += Math.PI
      m.crossed.clear()
      m.returning = false
      if (owner) {
        const target = m.cast.source
        m.cast = {
          ...m.cast,
          source: owner,
          target,
          node: { ...m.cast.node, id: 0, children: { cast: [], expire: [], hit: [], kill: [] } },
        }
        m.heading = angleTo(m, target)
      }
    }
    for (const z of zones) {
      if (z.end <= frame || z.hp <= 0) continue
      const k = z.kind,
        p = z.center
      const friendly = z.owner.side === m.cast.source.side
      if (k === 'freeze' || k === 'hasteAura' || k === 'well') {
        if (friendly || !close(m, p, z.radius)) continue
        if (k === 'well') m.heading += Math.sin(angleTo(m, p) - m.heading) * 0.18
        if (k === 'hasteAura' && frame % 3) stopped = true
        if (k === 'freeze') {
          stopped = true
          if (m.cast.source.animal.pact !== 'mono' && !m.cast.node.elements.includes('ice'))
            m.cast = { ...m.cast, node: { ...m.cast.node, elements: ['ice', ...m.cast.node.elements] } }
        }
        continue
      }
      if (m.touched.has(z.id)) continue
      if (k === 'golem') {
        if (friendly || !Number.isFinite(contact(m.previous, m, p, z.radius + m.radius, 120))) continue
      } else if (
        !['aegis', 'gate', 'fork', 'reverse', 'mirror', 'storm', 'portal'].includes(k) ||
        Math.abs(m.z - p.z) > z.radius ||
        Math.abs(m.x - p.x) > m.radius + 12
      )
        continue
      m.touched.add(z.id)
      if (!friendly) {
        if (k === 'aegis' || k === 'golem') {
          const force = Math.max(1, Math.round(m.cast.node.power * m.cast.ratio * m.power))
          z.hp -= force
          z.stored += force
          z.owner.blocked += force
          cue(z.owner, z.owner, 'clash', 0, place(m), place(m))
          return 'absorb'
        }
        if (k === 'mirror') turn(z.owner)
        if (k === 'reverse') {
          turn()
          m.diverted = true
        }
      } else {
        if (k === 'gate') m.power *= 1.7
        if (k === 'fork') split(m)
        if (k === 'storm' && m.cast.source.animal.pact !== 'mono')
          m.cast = {
            ...m.cast,
            node: { ...m.cast.node, elements: ['bolt'], chain: m.cast.node.chain + 1 },
          }
        if (k === 'portal' && z.exit) {
          m.x = z.exit.x
          m.z = z.exit.z
          m.previous = place(m, m.y)
          m.heading = angleTo(m, m.cast.target)
        }
      }
    }
    for (const f of enemies(m.cast.source))
      if (close(m, f, 64) && react(f, 'reflect')) {
        turn(f)
        break
      }
    return stopped ? 'hold' : 'fly'
  }
  return {
    zones,
    tick,
    deal,
    curse,
    hush,
    heal,
    grant,
    assist,
    begin,
    aimSkill,
    releaseSkill,
    castEvent,
    payLife,
    intercept,
  }
}
