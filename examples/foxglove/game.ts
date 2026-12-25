import { connectForest, type Enemy } from './combat'
import { grounded } from './missiles'
import { restoreGame } from '../../packages/engine/src/composition/index'
import { sameData } from '../../packages/engine/src/declarations'
import { sweepSphere } from '../../packages/engine/src/domains/physics'
import { executionOrder } from '../../packages/engine/src/composition/graph'
import { hash } from '../../packages/engine/src/field-noise'
import {
  plan,
  modes,
  type Mode,
  foxOptions,
  hz,
  creatures,
  heroStats,
  meadow,
  shrines,
  skills,
  tick,
  upgrades,
  waves,
  type Skill,
  type Species,
} from './rules'

export type Point = { x: number; z: number }
export type Input = Point & { dash: boolean }
export type Effect = Point & {
  end?: Point
  kind:
    | 'ice'
    | 'chain'
    | 'block'
    | 'shrine'
    | 'comet'
    | 'shot'
    | 'burst'
    | 'spark'
    | 'dash'
    | 'hurt'
    | 'heal'
    | 'collect'
    | 'level'
    | 'nova'
    | 'slam'
    | 'wave'
    | 'victory'
    | 'loss'
  value: number
}
export type { Mode } from './rules'
export const dist = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.z - b.z)
// Keep the original fixed-step contact policy. Test the endpoint so a bullet
// overlapping several creatures respects their stable spawn order.
function touches(p: Point, radius: number, target: Point, size: number) {
  const at = [p.x, 0, p.z] as const
  return !!sweepSphere(at, at, radius, [target.x, 0, target.z], size)
}
const tau = 2 * Math.PI
const start: [Species, number, number][] = [
  ['imp', -4.3, -2.4],
  ['cap', 5.7, -3.5],
  ['imp', 3.9, 1.7],
  ['imp', -6.8, 3.6],
  ['cap', -8.4, -1.1],
  ['imp', 8.1, 3.4],
  ['imp', 2.4, -5.6],
  ['imp', -2.3, 5.7],
  ['bat', -6.6, -5.1],
  ['bat', 8.6, -1.2],
]
export function createRun(seed = 41, compiled = plan) {
  return connect(heroStats(compiled.create({ seed })), seed)
}
export function restoreRun(snapshot: unknown, compiled = plan) {
  // Missiles in the air are part of the saved game. Its rules must still match.
  const run = restoreGame(snapshot, {}, foxOptions)
  try {
    if (!sameData(grounded(run.ir), compiled.ir)) throw Error('Different forest rules')
    const state = connect(heroStats(run))
    const time = state.frame * tick
    const read = state.stats.read
    if (
      !state.mode ||
      state.seed !== run.initialSeed ||
      !Number.isSafeInteger(state.frame) ||
      state.frame < 0 ||
      run.tick !== Math.round(time * 1e6) ||
      time < waves[state.wave].at ||
      time >= (waves[state.wave + 1]?.at ?? Infinity) ||
      state.enemies.some((e) => e.id >= state.serial) ||
      state.wells.length !== shrines.length ||
      state.wells.some((w, i) => w.x !== shrines[i].x || w.z !== shrines[i].z) ||
      (state.mode === 'choose') !== !!state.choices.length ||
      (state.mode === 'choose' &&
        (read('xp') < read('cost') || state.choices.some((k) => read(k) >= upgrades[k].max))) ||
      (state.warning > 0 && !state.enemies.some((e) => e.kind === 'elder'))
    )
      throw Error('Invalid forest checkpoint')
    return state
  } catch (error) {
    run.dispose()
    throw error
  }
}
function connect(stats: ReturnType<typeof heroStats>, seed?: number) {
  const hero = {
    get x() {
      return stats.read('x')
    },
    get z() {
      return stats.read('z')
    },
    get angle() {
      return stats.read('heading')
    },
    get walking() {
      return stats.read('walking') === 1
    },
    get immune() {
      return stats.read('immune')
    },
    get dash() {
      return stats.read('dash')
    },
    get cooldown() {
      return stats.read('cooldown')
    },
  }
  const state = connectForest(stats.run, {
    hero,
    stats,
    get mode(): Mode {
      return modes[stats.read('mode')]
    },
    set mode(mode: Mode) {
      stats.enter(mode)
    },
    get frame() {
      return stats.read('frame')
    },
    get rerolls() {
      return stats.read('rerolls')
    },
    get round() {
      return stats.read('round')
    },
    get vacuum() {
      return stats.read('vacuum')
    },
    get blocked() {
      return !!stats.read('blocked')
    },
    get streak() {
      return stats.read('streak')
    },
    effects: [] as Effect[],
  })
  if (seed === undefined) return state
  state.seed = seed
  for (const [kind, x, z] of start) spawn(state, kind, { x, z })
  for (const [x, z] of [
    [-2.7, 1.4],
    [2.9, -2.1],
    [4.4, 4.5],
    [-5.1, -4.2],
    [-7, 0.6],
  ])
    state.drops.push({ x, z, xp: 1 })
  return state
}
export type Run = ReturnType<typeof createRun>
function spawn(s: Run, kind: Species, p: Point) {
  const elite = kind !== 'elder' && s.serial >= 30 && s.serial % 17 === 0
  s.enemies.push(
    s.combat.deploy({
      kind,
      x: p.x,
      z: p.z,
      id: s.serial++,
      hp: creatures[kind].hp * (elite ? 4 : 1) * (kind === 'elder' ? 1 : 1 + s.wave * 0.24),
      hit: 0,
      burn: 0,
      slow: 0,
      cut: 0,
      elite,
      reload: 0.87,
    }),
  )
}
function emit(s: Run, kind: Effect['kind'], p: Point, value = 0) {
  s.effects.push({ kind, x: p.x, z: p.z, value })
}
function draft(s: Run, reroll = false) {
  const read = s.stats.read
  if (read('xp') < read('cost')) return
  const remaining = skills.filter((k) => read(k) < upgrades[k].max)
  const pool =
    reroll && remaining.length > 3 ? remaining.filter((k) => !s.choices.includes(k)) : remaining
  if (!pool.length) return
  s.choices = []
  while (pool.length && s.choices.length < 3) {
    const index = Math.floor(hash(read('level'), s.choices.length, s.seed + s.round) * pool.length)
    s.choices.push(...pool.splice(index, 1))
  }
  s.mode = 'choose'
  emit(s, 'level', s.hero)
}
export function reroll(s: Run) {
  if (s.mode !== 'choose' || s.rerolls < 1) return
  s.stats.send('reroll')
  draft(s, true)
}
export const dashDelay = (s: Run) => s.stats.read('dashDelay')
export function choose(s: Run, k: Skill) {
  if (s.mode !== 'choose' || !s.choices.includes(k)) return
  s.stats.send(`learn${k}`)
  s.mode = 'play'
  s.choices = []
  draft(s)
}
function move(s: Run, input: Input) {
  const h = s.hero
  const walking = Math.hypot(input.x, input.z) > 0.1
  const heading = walking && !h.dash ? Math.atan2(input.x, input.z) : h.angle
  if (input.dash && !h.cooldown) {
    s.stats.send('dash')
    emit(s, 'dash', h)
  }
  s.stats.move(heading, walking)
}
function nearby(s: Run, index: number) {
  let a = hash(index, Math.floor(s.frame / hz), s.seed) * tau
  for (let i = 0; i < 10; i++, a += 2.4) {
    const x = s.hero.x + Math.cos(a) * 12,
      z = s.hero.z + Math.sin(a) * 10.6
    if (Math.hypot(x / meadow.x, z / meadow.z) < 1.01) return { x, z }
  }
  return { x: s.hero.x * 0.57, z: s.hero.z * 0.57 }
}
function director(s: Run) {
  const time = s.frame * tick
  if (s.wave !== s.stats.read('wave')) {
    s.wave = s.stats.read('wave')
    emit(s, 'wave', s.hero, s.wave + 1)
    if (s.wave === waves.length - 1) {
      spawn(s, 'elder', nearby(s, s.serial))
      s.nextSlam = time + 2
    }
  }
  s.spawn -= tick
  const wave = waves[s.wave]
  if (s.spawn <= 0 && s.enemies.length < 88) {
    spawn(s, wave.pack[s.serial % wave.pack.length], nearby(s, s.serial))
    s.spawn = wave.interval * (s.wave > 0 ? 0.64 : 1)
  }
}
function hurt(s: Run, amount: number) {
  if (s.hero.immune > 0) return
  if (s.blocked) {
    s.stats.send('block')
    emit(s, 'block', s.hero)
    return
  }
  s.stats.send('hurt', amount)
  emit(s, 'hurt', s.hero, amount)
  if (!s.stats.read('hp')) {
    s.mode = 'loss'
    emit(s, 'loss', s.hero)
  }
}
function volley(s: Run, e: Enemy, angle: number) {
  const { count, speed, reload } = s.stats.aim(e.kind, e.hp)
  s.launch(
    'seed',
    ...Array.from({ length: count }, (_, j) => {
      const a = angle + (j * tau) / count
      return { x: e.x, z: e.z, vx: Math.sin(a) * speed, vz: Math.cos(a) * speed, life: 2.7 }
    }),
  )
  e.reload = reload
}
function pursue(s: Run) {
  const h = s.hero,
    time = s.frame * tick
  for (let i = 0; i < s.enemies.length; i++) {
    const e = s.enemies[i],
      c = creatures[e.kind]
    if (dist(e, h) > 22) Object.assign(e, nearby(s, e.id))
    const angle =
      Math.atan2(h.x - e.x, h.z - e.z) + (e.kind === 'bat' ? 0.52 * Math.sin(time * 4 + e.id) : 0)
    const ranged = e.kind === 'bud'
    if ((ranged || e.kind === 'elder') && (e.reload -= tick) <= 0 && dist(e, h) < 9) volley(s, e, angle)
    const stride =
      (ranged && dist(e, h) < 6 ? 0 : 1) *
      c.speed *
      (1 + 0.095 * s.wave) *
      tick *
      (e.hit > 0 ? 0.25 : 1) *
      (e.slow ? 0.35 : 1) *
      (e.elite ? 1.27 : 1)
    e.x += Math.sin(angle) * stride
    e.z += Math.cos(angle) * stride
    for (let j = 0; j < i; j++) {
      const b = s.enemies[j],
        limit = (c.radius + creatures[b.kind].radius) * 0.91
      const dx = e.x - b.x,
        dz = e.z - b.z,
        d2 = dx * dx + dz * dz
      if (d2 >= limit * limit || !d2) continue
      const push = (limit / Math.sqrt(d2) - 1) * 0.41
      e.x += dx * push
      e.z += dz * push
      b.x -= dx * push
      b.z -= dz * push
    }
    if (touches(e, c.radius, h, 0.34)) hurt(s, c.damage * (e.elite ? 2 : 1))
    if (e.kind === 'elder') {
      if (time >= s.nextSlam) {
        s.target = { x: h.x, z: h.z }
        s.warning = 1
        s.nextSlam = time + 3.2
      }
      if (s.warning > 0 && (s.warning = Math.max(0, s.warning - tick)) === 0) {
        emit(s, 'slam', s.target, 2.65)
        if (dist(h, s.target) < 2.65) hurt(s, 28)
      }
    }
  }
  s.fly('seed', (b) => {
    const struck = touches(b, 0.25, h, 0.34)
    if (struck) hurt(s, 16)
    return struck
  })
}
export function orbit(s: Run, i: number) {
  const angle = s.frame * tick * 3.4 + (tau * i) / s.stats.read('wisp')
  return { x: s.hero.x + Math.cos(angle) * 2.15, z: s.hero.z + Math.sin(angle) * 2.15 }
}
function hit(s: Run, e: Enemy, damage: number, push: number, spell: Skill) {
  const power = Math.round(damage * s.stats.read('damageScale'))
  const applied = s.combat.strike(e, power, spell, s.hero)
  const ratio = (push / Math.max(dist(s.hero, e), 0.01)) * (e.kind === 'elder' ? 0.06 : 1)
  e.x += (e.x - s.hero.x) * ratio
  e.z += (e.z - s.hero.z) * ratio
  emit(s, 'spark', e, applied)
  if (e.hp > 0) return
  s.stats.send('defeat')
  if (e.elite) s.stats.send('elite')
  if (e.kind === 'elder') {
    s.mode = 'victory'
    s.warning = 0
    emit(s, 'victory', e)
  } else {
    s.drops.push({ x: e.x, z: e.z, xp: e.elite ? 7 : creatures[e.kind].xp })
    if (s.stats.read('kills') % 28 === 0) s.drops.push({ x: e.x + 0.4, z: e.z, xp: 0 })
  }
  emit(s, 'burst', e)
}
function spells(s: Run) {
  const {
    hero: h,
    stats: { read },
  } = s
  const closest = (p: Point) =>
    s.enemies.filter((e) => e.hp > 0).sort((a, b) => dist(a, p) - dist(b, p))[0]
  const ice = read('ice'),
    chain = read('chain'),
    comet = read('comet'),
    thorn = read('thorn')
  if (ice && !read('frost')) {
    const target = closest(h)
    if (target) {
      s.fields.push({ kind: 'ice', x: target.x, z: target.z, r: read('iceRadius'), life: 3.8 })
      s.stats.send('ice')
      emit(s, 'ice', target)
    }
  }
  if (comet && !read('meteor')) {
    const target = closest(h)
    if (target) {
      s.fields.push({ kind: 'comet', x: target.x, z: target.z, r: read('cometRadius'), life: 0.68 })
      s.stats.send('comet')
    }
  }
  s.fields = s.fields.filter((f) => {
    f.life -= tick
    for (const e of s.enemies) {
      if (e.hp <= 0 || dist(e, f) > f.r) continue
      if (f.kind === 'ice') {
        s.combat.mark(e, 'slow')
        if (s.frame % 36 === 0) hit(s, e, 3 * ice, 0, 'ice')
      } else if (f.life <= 0) hit(s, e, read('cometDamage'), 0.65, 'comet')
    }
    if (f.life <= 0 && f.kind === 'comet') emit(s, 'comet', f, f.r)
    return f.life > 0
  })
  if (chain && !read('shock')) {
    let struck = false
    for (const { from, to, target, multiplier } of s.combat.branches(h, chain)) {
      struck = true
      s.effects.push({ kind: 'chain', x: from[0], z: from[2], end: { x: to[0], z: to[2] }, value: 0 })
      hit(s, target.row, read('chainDamage') * multiplier, 0.1, 'chain')
    }
    if (struck) s.stats.send('chain')
  }
  if (h.dash && thorn)
    for (const e of s.enemies) {
      if (e.hp > 0 && !e.cut && dist(e, h) < 1.65) {
        s.combat.mark(e, 'cut')
        hit(s, e, 22 * thorn, 0.67, 'thorn')
      }
    }
}
function attacks(s: Run) {
  const {
    hero: h,
    stats: { read },
  } = s
  s.stats.send('cast')
  if (!read('fire') && s.enemies.length) {
    const targets = s.enemies.slice().sort((a, b) => dist(h, a) - dist(h, b))
    s.launch(
      'shot',
      ...Array.from({ length: read('bolt') }, (_, i) => {
        const target = targets[i % targets.length]
        const angle = Math.atan2(target.x - h.x, target.z - h.z)
        return { x: h.x, z: h.z, vx: Math.sin(angle) * 17, vz: Math.cos(angle) * 17, life: 1.55 }
      }),
    )
    s.stats.send('bolt')
    emit(s, 'shot', h)
  }
  s.fly('shot', (b) => {
    const target = s.enemies.find((e) => e.hp > 0 && touches(b, 0.2, e, creatures[e.kind].radius))
    if (target) hit(s, target, 12, 0.22, 'bolt')
    return !!target
  })
  const nova = read('nova'),
    pulse = nova && !read('pulse'),
    range = read('novaRadius')
  if (pulse) {
    emit(s, 'nova', h, range)
    s.stats.send('nova')
  }
  const wisps = Array.from({ length: read('wisp') }, (_, i) => orbit(s, i))
  for (const e of s.enemies) {
    if (e.hp > 0 && pulse && dist(e, h) <= range) hit(s, e, read('novaDamage'), 1, 'nova')
    if (e.hp > 0 && !e.burn && wisps.some((p) => touches(p, 0.4, e, creatures[e.kind].radius))) {
      hit(s, e, 14, 0.45, 'wisp')
      s.combat.mark(e, 'burn')
    }
  }
  spells(s)
  s.enemies = s.enemies.filter((e) => e.hp > 0)
}
function gather(s: Run) {
  for (const w of s.wells)
    if (!w.used && dist(w, s.hero) < 1.7) {
      w.used = true
      s.stats.send('shrine')
      emit(s, 'shrine', w)
    }
  s.stats.send('gather')
  const reach = s.vacuum ? 100 : s.stats.read('reach')
  s.drops = s.drops.filter((p) => {
    const d = dist(p, s.hero)
    if (d < 0.46) {
      s.stats.send(p.xp ? 'collect' : 'heal', p.xp || 25)
      emit(s, p.xp ? 'collect' : 'heal', p)
      return false
    }
    if (d < reach) {
      const t = Math.min(1, (tick * (s.vacuum ? 27 : 12)) / d)
      p.x += (s.hero.x - p.x) * t
      p.z += (s.hero.z - p.z) * t
    }
    return true
  })
  draft(s)
}
// The host resolves spatial contacts and emits commands to the compiled Fox rules.
// A terminal hit cancels the remaining phases of this tick.
export const phases = {
  move: [],
  director: ['move'],
  pursue: ['director'],
  attacks: ['pursue'],
  gather: ['attacks'],
} as const
const systems = { move, director, pursue, attacks, gather }
const pipeline = executionOrder(
  new Map(Object.entries(phases) as [keyof typeof phases, readonly (keyof typeof phases)[]][]),
).map((key) => systems[key])
export function step(s: Run, input: Input) {
  if (s.mode === 'ready' && (input.x || input.z || input.dash)) s.mode = 'play'
  if (s.mode !== 'play') return
  s.stats.advance(s.frame + 1)
  for (const run of pipeline) {
    if (s.mode !== 'play') break
    run(s, input)
  }
}
