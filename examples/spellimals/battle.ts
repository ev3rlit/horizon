import { wardCapacity } from './grimoire'
import { rites, state } from './rites'
import { chainHits } from 'everlight-engine/gameplay/spells'
import { arc, hz, openWorld, type Body } from './gas'
import { sides, type Animal, type Party, type Side } from './cards'
import {
  advance,
  angleTo,
  clamp,
  collide,
  contact,
  crossing,
  distance2,
  launch,
  nearest,
  place,
  wall,
  type Flight,
  type Point,
  type Position,
} from './flight'
import { prepare, stream, type Element, type Pattern, type Timing } from './spell'

export const combatRules = { frames: hz * 35, perCast: 48, inFlight: 640, eliteEvery: 5, impactKnee: 24 }
export const champion = (round: number) => round % combatRules.eliteEvery === 0
export type Outcome = Side | 'draw'
export type Meter = { activations: number; damage: number; healing: number; kills: number }
const meter = (): Meter => ({ activations: 0, damage: 0, healing: 0, kills: 0 })
export type Fighter = Point &
  ReturnType<typeof state> & {
    side: Side
    animal: Animal
    body: Body
    plan: Pattern[]
    meters: Meter[]
    stats: Meter
    radius: number
    maxHp: number
    hp: number
    elite: boolean
    lane: number
    heading: number
    wave: number
    release: number
    lastCast: number
    lastHit: number
    fallen: number
    steps: number
    drift: Point
  }
type Cast = {
  source: Fighter
  node: Pattern
  origin: Position
  target: Fighter
  budget: { remaining: number; damage: Map<Fighter, number>; spent: number }
  at: number
  ratio: number
  angle: number
  lastTrigger?: number
  depth?: number
  ignore?: Fighter
}
export type Missile = Flight & { touched: Set<number>; diverted?: boolean; cast: Cast; id: number }
export type Field = { cast: Cast; center: Position; end: number; radius: number }
export type Cue = {
  kind:
    | 'skill'
    | 'cast'
    | 'beam'
    | 'link'
    | 'hit'
    | 'heal'
    | 'fall'
    | 'burst'
    | 'clash'
    | 'ward'
    | 'pulse'
    | 'split'
  source: number
  ward?: 'apply' | 'absorb' | 'break'
  elements: readonly Element[]
  element: Element
  from: Position
  to: Position
  amount: number
  unit: number
}

function formation(size: number, i: number, side: Side) {
  const rows = Math.min(9, size > 6 ? Math.ceil(Math.sqrt(size * 1.5)) : Math.min(size, 3))
  const column = Math.floor(i / rows),
    row = i % rows
  const count = Math.min(rows, size - column * rows)
  const lane = (row - (count - 1) / 2) * Math.min(146, 352 / (rows - 1 || 1))
  const sign = side === 'dawn' ? -1 : 1
  const x =
    sign *
    (size <= 3
      ? 173 + Math.abs(lane) * 0.735
      : 143 + column * Math.min(94, 212 / Math.floor((size - 1) / rows)) + Math.abs(lane) * 0.13)
  return { x, z: lane, lane }
}

type Rally = { side: Side; barrier: number }
export type CombatContext = {
  fighters: Fighter[]
  events: Cue[]
  arts: ReturnType<typeof rites>
  teams: Record<Side, Fighter[]>
  missiles: Missile[]
}
export type CombatDirector = {
  begin(frame: number): void
  command(u: Fighter): boolean
  steer(u: Fighter): Point | undefined
  resolve(): void
  emitted(u: Fighter, node: Pattern): void
  finish(): Outcome | undefined
}
type CombatSpec = {
  seed: number
  round: number
  squads: Record<Side, Animal[]>
  rally?: Rally
  positions?: Record<Side, (Point & { lane: number })[]>
  direct?: (context: CombatContext) => CombatDirector
}

export function battle(seed: number, round: number, party: Party, rally?: Rally) {
  const squads = { dawn: party.dawn.units, dusk: party.dusk.units }
  return Object.assign(runCombat({ seed, round, squads, rally }), { party })
}

/** Open a fresh simulation, releasing partially enlisted actors on setup failure. */
export function runCombat(spec: CombatSpec) {
  const world = openWorld(spec.seed)
  try {
    return initialize(spec, world)
  } catch (error) {
    world.dispose()
    throw error
  }
}

function initialize(
  { seed, round, squads, rally, positions, direct }: CombatSpec,
  world: ReturnType<typeof openWorld>,
) {
  let disposed = false
  const dice = stream(seed, round, 'battle')
  let frame = 0,
    serial = 0,
    denied = 0
  let outcome: Outcome | undefined
  const fighters: Fighter[] = []
  const events: Cue[] = []
  const queue: Cast[] = []
  const missiles: Missile[] = []
  const fields: Field[] = []
  // During a tick the current queue is separate from the next queue.
  // Keep each reservation until its cast has emitted or been rescheduled.
  let resolving = 0
  const load = () => missiles.length + fields.length + queue.length + resolving
  for (const side of sides) {
    const units = squads[side]
    const slots = units.map((u) => u.id)
    const order = round === 1 ? slots : stream(seed, round, side, 'formation').shuffle(slots)
    for (const animal of units) {
      const elite = side === 'dusk' && animal.id === 0 && champion(round)
      const attrs = elite
        ? {
            ...animal.stats,
            health: Math.round(animal.stats.health * 1.6),
            power: animal.stats.power + 5,
          }
        : animal.stats
      const setup = state(animal, 22 + dice.integer(31))
      const mod = setup.profile.mod
      const body = world.enlist(
        {
          ...attrs,
          health: Math.round(attrs.health * (mod.hp ?? 1)),
          mana: Math.max(setup.profile.mana, attrs.mana * (mod.pool ?? 1)),
        },
        side,
        animal.spell[0].element,
        animal.pact === 'void' ? 'none' : animal.pact === 'armor' ? 'slow' : 'normal',
        setup.profile.rest,
        wardCapacity(animal.spell),
      )
      if (rally?.side === side) body.guard(rally.barrier)
      const plan = prepare(animal.spell, body.actor.read('Power'))
      const root = plan[0]
      if (animal.pact === 'mono') for (const node of plan) node.elements = [animal.spell[0].element]
      if (animal.pact === 'pure' || animal.pact === 'compress')
        root.children = { cast: [], hit: [], expire: [], kill: [] }
      if (mod.repeat)
        root.volleys.push(
          ...root.volleys.map((v) => ({ ...v, delay: v.delay + Math.round(mod.repeat! * hz) })),
        )
      if (mod.shots)
        root.volleys = root.volleys.flatMap((v) =>
          Array.from({ length: mod.shots! }, (_, i) => ({
            ...v,
            angle: v.angle + (i - 5.5) * mod.spread!,
          })),
        )
      fighters.push({
        ...setup,
        ...(positions?.[side][animal.id] ?? formation(units.length, order[animal.id], side)),
        side,
        animal,
        elite,
        body,
        plan,
        drift: { x: 0, z: 0 },
        radius: Math.max(11.4, 27 * Math.min(1, 4 / units.length) ** 0.4) * (elite ? 1.2 : 1),
        hp: body.actor.read('Health'),
        maxHp: body.actor.read('Maximum'),
        meters: [...plan.map(meter), meter(), meter()],
        stats: meter(),
        wave: dice.integer(628) / 100,
        heading: side === 'dawn' ? 0 : Math.PI,
        release: 0,
        lastCast: -999,
        lastHit: -999,
        fallen: -1,
        steps: 0,
      })
    }
  }
  const teams = {
    dawn: fighters.filter((u) => u.side === 'dawn'),
    dusk: fighters.filter((u) => u.side === 'dusk'),
  }
  const enemies = (u: Fighter) => teams[u.side === 'dawn' ? 'dusk' : 'dawn']
  const alive = (u: Fighter) => u.hp > 0
  const aim = (u: Fighter, from: Point = u) =>
    nearest(from, enemies(u), (v) => alive(v) && v.hidden <= frame) ?? nearest(from, enemies(u), alive)
  const active = (side: Side) => teams[side].filter(alive)
  const arts = rites({
    fighters,
    events,
    enemies,
    friends: (u) => active(u.side),
    copy: (from, to) => {
      const target = aim(to)
      if (target) fire(from, target, 0.5, place(to, 45))
    },
  })
  const director = direct?.({ fighters, events, arts, teams, missiles })
  const delayed: { at: number; resolve: () => void }[] = []
  function fire(u: Fighter, target: Fighter, ratio: number, origin = place(u, 45)) {
    origin.x += Math.cos(u.heading) * u.radius
    origin.z += Math.sin(u.heading) * u.radius
    enqueue(
      {
        source: u,
        node: u.plan[0],
        origin,
        target,
        budget: { remaining: combatRules.perCast, damage: new Map(), spent: 0 },
        at: frame,
        ratio,
        angle: 0,
      },
      0,
      origin,
      target,
    )
  }
  function cue(
    kind: Cue['kind'],
    cast: Cast,
    from: Position,
    to: Position = from,
    amount = 0,
    u = cast.source,
  ) {
    events.push({
      kind,
      source: cast.source.body.actor.id,
      elements: cast.node.elements,
      element: cast.node.elements[0],
      from: { ...from },
      to: { ...to },
      amount,
      unit: u.body.actor.id,
    })
  }
  function record({ source, node }: Cast, key: keyof Meter, amount: number) {
    source.stats[key] += amount
    source.meters[node.id][key] += amount
  }
  function enqueue(parent: Cast, id: number, origin: Position, target: Fighter, struck?: Fighter) {
    const node = parent.source.plan[id]
    const neighbors = struck
      ? enemies(parent.source)
          .filter((u) => u !== struck && alive(u))
          .sort((a, b) => distance2(a, origin) - distance2(b, origin))
      : []
    const before = queue.length
    let flank = 0
    for (const v of node.volleys) {
      if (parent.budget.remaining <= 0 || load() >= combatRules.inFlight) {
        denied++
        continue
      }
      parent.budget.remaining--
      // The centre shard can damage the original victim. The lateral shards
      // must first clear it or every split would vanish on its first tick.
      const fork = neighbors.length > 0 && Math.abs(v.angle) > 0.15
      queue.push({
        source: parent.source,
        node,
        origin,
        target: fork ? neighbors[flank++ % neighbors.length] : target,
        ignore: fork ? struck : undefined,
        budget: parent.budget,
        at: frame + v.delay,
        angle: fork ? v.angle * 0.28 : v.angle,
        ratio: parent.ratio * v.ratio,
      })
    }
    if (queue.length - before > 1 && node.volleys.some((v) => v.angle !== 0))
      cue('split', { ...parent, node }, origin)
  }
  function trigger(cast: Cast, when: Timing, origin: Position, struck?: Fighter) {
    const children = cast.node.children[when]
    if (!children.length) return
    // A beam, or one pulse of a field, can strike a whole line together.
    // Emit one volley per impact frame, even when several bodies overlap.
    if (when === 'hit') {
      if (cast.lastTrigger === frame) return
      cast.lastTrigger = frame
    }
    const target = aim(cast.source, origin)
    if (!target) return
    for (const id of children) {
      enqueue(cast, id, origin, target, struck)
      if (cast.source.animal.pact === 'chaos') enqueue(cast, id, origin, target, struck)
    }
  }
  function heal(cast: Cast, target: Fighter, amount: number) {
    arts.heal(cast.source, target, amount, cast.source.meters[cast.node.id])
  }
  function hurt(cast: Cast, target: Fighter, power: number, incoming = cast.origin) {
    if (!alive(target)) return 0
    // A cast and all its descendants share one per-victim damage curve.
    // Accumulate before rounding, so a hundred weak branches cannot each
    // force a minimum hit of one. Other casters retain their full impact.
    const { damage: ledger } = cast.budget
    const knee = combatRules.impactKnee
    const extra = 6 + cast.source.animal.stats.power * 0.9
    // Small, unmodified attacks still matter against healing and shields.
    // Diminishing returns apply to the entire tree, not each branch.
    const total = (n: number) => (n <= knee ? n : knee + extra * (1 - Math.exp(-(n - knee) / extra)))
    const before = ledger.get(target) ?? 0
    const concentration = target.animal.pact === 'focusLock' && target.release > frame ? 20 : 0
    const resist = target.body.actor.read('Resist') + (target.morphed > frame ? 18 : 0) - concentration
    const after = before + power * 1.8 * (1 - resist / 100)
    ledger.set(target, after)
    const powerLeft = (n: number) =>
      Math.round(n < 32 ? n : 32 + extra * 1.9 * (1 - Math.exp(-(n - 32) / (extra * 1.9))))
    const spent = cast.budget.spent
    cast.budget.spent += total(after) - total(before)
    const damage = powerLeft(cast.budget.spent) - powerLeft(spent)
    if (!damage) return 0
    const actual = arts.deal(
      cast.source,
      target,
      damage,
      cast.source.meters[cast.node.id],
      true,
      cast.node.id,
      { incoming, elements: cast.node.elements },
    )
    if (!alive(target)) trigger(cast, 'kill', place(target))
    return actual
  }
  function hit(cast: Cast, target: Fighter, multiplier = 1, incoming = cast.origin) {
    if (!alive(target)) return
    const { source, node } = cast,
      tags = node.elements
    const center = place(target)
    const fire = tags.includes('fire'),
      charged = target.body.actor.readTagCount('State.Charge') > 0
    const power =
      node.power *
      cast.ratio *
      multiplier *
      (fire ? (charged ? 1.65 : 1.25) : 1) *
      (tags.includes('wind') ? 1.15 : 1) *
      (1 + (tags.length - 1) * 0.12)
    const damage = hurt(cast, target, power, incoming)
    if (alive(target)) {
      if (tags.includes('ice')) source.body.mark(target.body.actor, 'State.Chill')
      if (tags.includes('venom')) source.body.mark(target.body.actor, 'State.Exposed')
      if (tags.includes('bolt')) source.body.mark(target.body.actor, 'State.Charge')
      if (tags.includes('wind')) target.drift.x += source.side === 'dawn' ? 1.8 : -1.8
    }
    if (node.drain) heal(cast, source, damage * node.drain)
    if (tags.includes('light')) {
      const weak = active(source.side).sort((a, b) => a.hp / a.maxHp - b.hp / b.maxHp)[0]
      if (weak) heal(cast, weak, damage * 0.32)
    }
    const gravity = tags.includes('gravity')
    const splash = node.blast + (node.form === 'orb' ? 0.48 : 0) + (gravity ? 0.32 : 0)
    const fuse = source.animal.pact === 'fuse'
    function explode() {
      const radius = (gravity ? 135 : 109) * (fuse ? 3 : 1)
      cue('burst', cast, center, undefined, radius)
      const crowd = enemies(source).filter(
        (u) => alive(u) && u !== target && distance2(u, center) <= radius ** 2,
      )
      for (const u of crowd) {
        hurt(cast, u, (power * (splash || 0.55)) / Math.sqrt(crowd.length))
        if (gravity) {
          u.drift.x += (center.x - u.x) * 0.027
          u.drift.z += (center.z - u.z) * 0.027
        }
      }
    }
    if (fuse) {
      if (delayed.length < 128) delayed.push({ at: frame + 120, resolve: explode })
      else denied++
    } else if (splash > 0) explode()
    const hops = Math.min(arc.hitsByLevel.length, node.chain + Number(tags.includes('bolt')))
    if (hops) {
      const candidates = enemies(source)
        .filter((u) => u !== target && alive(u))
        .map((u) => ({
          actor: u.body.actor,
          center: [u.x, 0, u.z] as const,
          u,
        }))
      let strength = 0.55
      for (const jump of chainHits(arc, world.api, hops, [center.x, 0, center.z], candidates)) {
        cue('link', cast, { x: jump.from[0], y: 40, z: jump.from[2] }, place(jump.target.u))
        hurt(cast, jump.target.u, power * strength * jump.multiplier, {
          x: jump.from[0],
          y: 40,
          z: jump.from[2],
        })
        strength *= 0.7
      }
    }
    trigger(cast, 'hit', center, target)
    if (
      source.animal.pact === 'fractal' &&
      (cast.depth ?? 0) < 4 &&
      ['projectile', 'orb', 'shield'].includes(node.form)
    ) {
      const next = aim(source, center)
      if (next)
        for (const angle of [-0.23, 0.23]) {
          if (!cast.budget.remaining || load() >= combatRules.inFlight) {
            denied++
            break
          }
          if (angle < 0) cue('split', cast, center)
          cast.budget.remaining--
          queue.push({
            ...cast,
            depth: (cast.depth ?? 0) + 1,
            ratio: cast.ratio * 0.4,
            angle,
            at: frame + 1,
            target: next,
            origin: center,
            ignore: target,
            lastTrigger: undefined,
          })
        }
    }
  }

  function emit(cast: Cast) {
    const { source, node, origin } = cast
    const target = alive(cast.target) ? cast.target : aim(source, origin)
    if (!target) return
    if (target.hidden > frame) cast.angle += Math.sin(frame * 1.39 + target.wave) * 0.31
    record(cast, 'activations', 1)
    cue('cast', cast, origin)
    director?.emitted(source, node)
    trigger(cast, 'cast', origin)
    if (node.form === 'beam') {
      const a = angleTo(origin, target) + cast.angle
      const end = { x: origin.x + Math.cos(a) * 1050, y: 38, z: origin.z + Math.sin(a) * 1050 }
      let last = place(target)
      let intensity = 0.9
      for (const { u } of enemies(source)
        .map((u) => ({ u, t: contact(origin, end, u, u.radius + 12, 90) }))
        .filter(({ u, t }) => alive(u) && Number.isFinite(t))
        .sort((a, b) => a.t - b.t)) {
        hit(cast, u, intensity)
        intensity *= 0.74
        last = place(u)
      }
      cue('beam', cast, origin, last)
      trigger(cast, 'expire', last)
    } else if (node.form === 'field') {
      fields.push({ cast, center: place(target, 1), end: frame + 60, radius: 93 })
    } else {
      if (node.form === 'shield' && alive(source)) {
        arts.grant(source, Math.max(1, Math.round(node.power * cast.ratio * 0.34)))
      }
      const decoy = arts.zones.find(
        (z) => z.owner.side !== source.side && z.kind === 'golem' && z.hp > 0,
      )
      const flight = launch(node, origin, decoy?.center ?? target, cast.angle)
      const mod = source.profile.mod
      if (mod.size) flight.radius *= mod.size
      if (mod.speed) {
        flight.speed *= mod.speed
        flight.duration /= mod.speed
      }
      if (cast.ignore) flight.crossed.add(cast.ignore.body.actor.id)
      missiles.push({ ...flight, touched: new Set(), cast, id: ++serial })
    }
  }
  function channel() {
    for (let i = fields.length - 1; i >= 0; i--) {
      const { cast, center, end, radius } = fields[i]
      if ((end - frame) % 20 === 0 && end - frame < 60) {
        cue('pulse', cast, center, undefined, radius)
        const crowd = enemies(cast.source).filter(
          (u) => alive(u) && distance2(u, center) < (radius + u.radius) ** 2,
        )
        for (const u of crowd) hit(cast, u, 0.36 / Math.sqrt(Math.max(1, crowd.length / 2)))
      }
      if (end === frame) {
        trigger(cast, 'expire', center)
        fields.splice(i, 1)
      }
    }
  }

  function fly() {
    const expired = new Set<Missile>()
    const fragments: Missile[] = []
    for (const m of missiles) {
      const action = arts.intercept(m, (shot) => {
        for (const offset of [-0.18, 0.18]) {
          if (load() + fragments.length >= combatRules.inFlight || !shot.cast.budget.remaining) {
            denied++
            break
          }
          if (offset < 0) cue('split', shot.cast, place(shot, shot.y))
          shot.cast.budget.remaining--
          fragments.push({
            ...shot,
            id: ++serial,
            heading: shot.heading + offset,
            power: shot.power * 0.55,
            previous: place(shot, shot.y),
            touched: new Set(shot.touched),
            crossed: new Set(shot.crossed),
            cast: { ...shot.cast },
          })
        }
      })
      if (action === 'absorb') {
        expired.add(m)
        continue
      }
      if (action === 'hold') {
        m.previous = place(m, m.y)
        continue
      }
      const { node, source } = m.cast
      const tracking = !m.diverted && (node.form === 'orb' || node.paths.includes('seek'))
      if (!advance(m, node, source, tracking ? aim(source, m) : undefined)) expired.add(m)
    }
    missiles.push(...fragments)
    // Opposed elemental projectiles can quench each other in midair.
    for (let i = 0; i < missiles.length; i++) {
      const a = missiles[i],
        element = a.cast.node.elements[0]
      if (expired.has(a) || !(element === 'ice' || element === 'fire')) continue
      for (let j = i + 1; j < missiles.length; j++) {
        const b = missiles[j]
        if (
          expired.has(b) ||
          a.cast.source.side === b.cast.source.side ||
          !collide(element, b.cast.node.elements[0])
        )
          continue
        const collision = crossing(a, b)
        if (!collision) continue
        expired.add(a)
        expired.add(b)
        Object.assign(a, collision)
        Object.assign(b, collision)
        cue('clash', a.cast, collision)
        break
      }
    }
    for (const m of missiles) {
      if (expired.has(m)) continue
      const { node, source } = m.cast
      const contacts: { u: Fighter; t: number }[] = []
      for (const u of enemies(source)) {
        if (!alive(u) || m.crossed.has(u.body.actor.id)) continue
        const t = contact(m.previous, m, u, u.radius + m.radius, 72 + m.radius)
        if (t !== Infinity) contacts.push({ u, t })
      }
      for (const { u } of contacts.sort((a, b) => a.t - b.t)) {
        hit(m.cast, u, m.power * (node.form === 'shield' ? 0.77 : 1), m.previous)
        m.crossed.add(u.body.actor.id)
        if (--m.pierce < 0) {
          expired.add(m)
          break
        }
      }
    }
    for (let i = missiles.length - 1; i >= 0; i--)
      if (expired.has(missiles[i])) {
        const [m] = missiles.splice(i, 1)
        trigger(m.cast, 'expire', place(m, m.y))
      }
  }

  function confine(u: Fighter) {
    u.x = clamp(u.x, u.side === 'dawn' ? 33 - wall.x : 62, u.side === 'dawn' ? -62 : wall.x - 33)
    u.z = clamp(u.z, 33 - wall.z, wall.z - 33)
  }

  // Wind and gravity are impulses. Resolve them together, then project
  // overlapping allies apart in stable id order, even if a dozen fields
  // pulse on the same tick. No frame-rate-dependent physics or teleports.
  function settle(team: Fighter[]) {
    const live = team.filter(alive)
    for (const u of live) {
      const v = u.drift
      const damp = 0.85 / Math.max(1, Math.hypot(v.x, v.z) / 3.6)
      v.x *= damp
      v.z *= damp
      u.x += v.x
      u.z += v.z
      confine(u)
    }
    const vertical = team.length > 36 ? 1.86 : team.length > 15 ? 2.12 : 2.31
    for (let pass = 0; pass < 2; pass++)
      for (let i = 0; i < live.length; i++) {
        const a = live[i]
        for (let k = i + 1; k < live.length; k++) {
          const b = live[k],
            r = a.radius + b.radius
          const dx = b.x - a.x,
            dz = b.z - a.z
          const d2 = (dx / 1.68) ** 2 + (dz / vertical) ** 2
          if (d2 >= r * r) continue
          const delta = d2 === 0 ? r / 2 : 0.5 * (r / Math.sqrt(d2) - 1)
          const x = d2 === 0 ? delta : dx * delta,
            z = dz * delta
          a.x -= x
          a.z -= z
          b.x += x
          b.z += z
          confine(a)
          confine(b)
        }
      }
  }

  function command(u: Fighter) {
    const target = aim(u)
    if (!target) return
    u.heading = angleTo(u, target)
    const time = frame / hz
    const pace = u.body.actor.read('Pace') / hz
    const want = 365 + 38 * Math.cos(u.wave)
    const range = Math.sqrt(distance2(u, target))
    const evade = director?.steer(u)
    const dx = evade?.x ?? Math.cos(u.heading) * clamp((range - want) / 92, -0.38, 1)
    const dz =
      evade?.z ??
      clamp((target.z * 0.09 + u.lane * 0.91 - u.z) / 58 + 0.6 * Math.sin(u.wave + time * 1.65), -1, 1)
    const { profile: p, animal } = u
    if (u.stun > frame || u.channel > frame) return
    const canCast = frame >= u.first && u.silence <= frame
    if (canCast && !u.release && !u.skillEnd) {
      arts.aimSkill(u)
      if (
        !u.skillEnd &&
        u.body.ready(p.mana) &&
        (!u.attacks || animal.pact !== 'finale') &&
        frame >= u.nextAttack
      ) {
        const wind = Math.ceil(p.wind * (u.fast > frame ? 0.68 : 1))
        u.release = frame + wind
        arts.begin(u, wind)
      }
    }
    const speed = u.skillEnd
      ? 0
      : u.release
        ? animal.pact === 'focusLock'
          ? 0
          : animal.pact === 'stride'
            ? 1
            : 0.24
        : 1
    const scale = (speed * pace) / Math.max(1, Math.hypot(dx, dz))
    u.x += dx * scale
    u.z += dz * scale
    confine(u)
    u.steps += Math.hypot(dx, dz) * scale
    if (u.skillEnd === frame) {
      arts.releaseSkill(u)
      return
    }
    if (u.release === frame) {
      u.release = 0
      if (!u.body.ready(p.mana)) return
      u.body.cast(p.mana)
      u.lastCast = frame
      u.nextAttack = frame + p.rest
      u.attacks++
      if (p.mod.health) arts.payLife(u, p.mod.health)
      if (animal.pact === 'chaos' && dice.integer(5) === 0) {
        u.notice = '시전 실패'
        u.noticeEnd = frame + 50
        return
      }
      arts.castEvent(u)
      if (!alive(u)) return
      if (arts.assist(u)) return
      const bonus =
        (u.blessed > frame ? 1.4 : 1) *
        (u.morphed > frame ? 1.65 : 1) *
        (animal.pact === 'burn' ? 2 - u.hp / u.maxHp : 1)
      fire(u, target, p.power * bonus)
    }
  }
  function remaining(side: Side) {
    return teams[side].reduce((n, u) => n + u.hp, 0) / teams[side].reduce((n, u) => n + u.maxHp, 0)
  }
  function tick() {
    if (outcome || disposed) return false
    world.advance(++frame)
    events.length = 0
    director?.begin(frame)
    arts.tick(frame)
    while (delayed.length && delayed[0].at <= frame) delayed.shift()!.resolve()
    // All living casters commit before resolving any hit in this frame.
    for (const u of fighters) if (alive(u) && !director?.command(u)) command(u)
    director?.resolve()
    const pending = queue.splice(0)
    resolving = pending.length
    for (const c of pending) {
      if (c.at > frame) queue.push(c)
      else emit(c)
      resolving--
    }
    channel()
    fly()
    for (const side of sides) settle(teams[side])
    if (director) outcome = director.finish()
    else if (!teams.dawn.some(alive) || !teams.dusk.some(alive) || frame >= combatRules.frames) {
      const diff = remaining('dawn') - remaining('dusk')
      outcome = diff === 0 ? 'draw' : diff > 0 ? 'dawn' : 'dusk'
    }
    return true
  }
  function unitReports() {
    return fighters.map((u) => ({
      side: u.side,
      id: u.animal.id,
      hp: u.hp,
      blocked: u.blocked,
      manaGiven: u.manaGiven,
      warded: u.warded,
      ...u.stats,
      attacks: u.attacks,
      skill: u.meters[u.plan.length],
      passive: u.meters[u.plan.length + 1],
      nodes: u.meters.slice(0, u.plan.length),
    }))
  }
  function result() {
    if (!outcome) throw Error('Round still active')
    return {
      seed,
      round,
      outcome,
      frame,
      denied,
      units: unitReports(),
    }
  }
  return {
    seed,
    round,
    rally,
    unitReports,
    zones: arts.zones,
    fighters,
    teams,
    missiles,
    fields,
    events,
    active,
    remaining,
    tick,
    result,
    get frame() {
      return frame
    },
    get outcome() {
      return outcome
    },
    get inFlight() {
      return load()
    },
    get denied() {
      return denied
    },
    dispose() {
      disposed = true
      world.dispose()
    },
  }
}
export const chargeRatio = (u: Fighter, frame: number) =>
  u.release || u.skillEnd ? clamp((frame - u.started) / Math.max(1, u.wind), 0, 1) : 0
export type Combat = ReturnType<typeof runCombat>
export type Battle = ReturnType<typeof battle>
export type Report = ReturnType<Battle['result']>
