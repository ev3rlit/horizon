import { connectForest, type Enemy } from './combat'
import { hash } from '../../src/engine/field-noise'
import {
  plan,
  guardian,
  creatures,
  dashCooldown,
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
export type Mode = 'ready' | 'play' | 'pause' | 'choose' | 'victory' | 'loss'
export const dist = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.z - b.z)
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
  const run = compiled.restore(snapshot)
  try {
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
  const heroState = () => stats.run.processor(guardian)
  const state = connectForest(
    stats.run,
    Object.defineProperties(
      { stats, effects: [] as Effect[] },
      Object.fromEntries(
        Object.keys(stats.run.processor(guardian)).map((name) => {
          const fields = stats.run.processor(guardian)
          const key = name as keyof typeof fields
          return [
            name,
            {
              enumerable: true,
              get: () => fields[key],
              set: (v: never) => {
                fields[key] = v
              },
            },
          ]
        }),
      ),
    ) as { stats: typeof stats; effects: Effect[] } & ReturnType<typeof heroState>,
  )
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
  s.rerolls--
  s.round++
  draft(s, true)
}
export const dashDelay = (s: Run) =>
  dashCooldown * (s.stats.read('wisp') && s.stats.read('thorn') ? 0.6 : 1)
export function choose(s: Run, k: Skill) {
  if (s.mode !== 'choose' || !s.choices.includes(k)) return
  s.stats.send(`learn${k}`)
  s.stats.send('heal', k === 'heart' ? 40 : 3)
  s.mode = 'play'
  s.choices = []
  s.hero.immune = Math.max(s.hero.immune, 0.55)
  draft(s)
}
function move(s: Run, input: Input) {
  const h = s.hero
  h.cooldown = Math.max(0, h.cooldown - tick)
  h.immune = Math.max(0, h.immune - tick)
  h.dash = Math.max(0, h.dash - tick)
  h.walking = Math.hypot(input.x, input.z) > 0.1
  if (h.walking && !h.dash) h.angle = Math.atan2(input.x, input.z)
  if (input.dash && !h.cooldown) {
    h.cooldown = dashDelay(s)
    h.dash = 0.16
    h.immune = 0.32
    emit(s, 'dash', h)
  }
  const speed = h.dash ? 21 : h.walking ? 4.65 * (1 + s.stats.read('magnet') * 0.1) : 0
  h.x += Math.sin(h.angle) * speed * tick
  h.z += Math.cos(h.angle) * speed * tick
  const scale = Math.max(1, Math.hypot(h.x / meadow.x, h.z / meadow.z))
  h.x /= scale
  h.z /= scale
}
function nearby(s: Run, index: number) {
  let a = hash(index, Math.floor(s.frame / 60), s.seed) * tau
  for (let i = 0; i < 10; i++, a += 2.4) {
    const x = s.hero.x + Math.cos(a) * 12,
      z = s.hero.z + Math.sin(a) * 10.6
    if (Math.hypot(x / meadow.x, z / meadow.z) < 1.01) return { x, z }
  }
  return { x: s.hero.x * 0.57, z: s.hero.z * 0.57 }
}
function director(s: Run) {
  const time = s.frame * tick
  if (s.wave + 1 < waves.length && time >= waves[s.wave + 1].at) {
    s.wave++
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
    s.blocked = false
    s.ward = 13 - 2 * s.stats.read('shell')
    s.hero.immune = 0.65
    emit(s, 'block', s.hero)
    return
  }
  s.stats.send('hurt', amount)
  s.hero.immune = 0.72
  emit(s, 'hurt', s.hero, amount)
  if (!s.stats.read('hp')) {
    s.mode = 'loss'
    emit(s, 'loss', s.hero)
  }
}
function volley(s: Run, e: Enemy, angle: number) {
  const boss = e.kind === 'elder'
  const count = boss ? (e.hp < creatures.elder.hp / 2 ? 16 : 10) : 1
  const speed = boss ? 5.7 : 6.3
  for (let j = 0; j < count; j++) {
    const a = angle + (j * tau) / count
    s.seeds.push({ x: e.x, z: e.z, vx: Math.sin(a) * speed, vz: Math.cos(a) * speed, life: 2.7 })
  }
  e.reload = boss ? 1.87 : 3.4
}
function pursue(s: Run) {
  const h = s.hero,
    time = s.frame * tick
  if (s.stats.read('shell') && (s.ward -= tick) <= 0) s.blocked = true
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
    if (dist(e, h) < c.radius + 0.34) hurt(s, c.damage * (e.elite ? 2 : 1))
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
  s.seeds = s.seeds.filter((b) => {
    b.x += b.vx * tick
    b.z += b.vz * tick
    b.life -= tick
    if (dist(b, h) < 0.59) {
      hurt(s, 16)
      return false
    }
    return b.life > 0
  })
}
export function orbit(s: Run, i: number) {
  const angle = s.frame * tick * 3.4 + (tau * i) / s.stats.read('wisp')
  return { x: s.hero.x + Math.cos(angle) * 2.15, z: s.hero.z + Math.sin(angle) * 2.15 }
}
function hit(s: Run, e: Enemy, damage: number, push: number, spell: Skill) {
  const power = Math.round(damage * (1 + 0.35 * s.stats.read('power')))
  const applied = s.combat.strike(e, power, spell, s.hero)
  const ratio = (push / Math.max(dist(s.hero, e), 0.01)) * (e.kind === 'elder' ? 0.06 : 1)
  e.x += (e.x - s.hero.x) * ratio
  e.z += (e.z - s.hero.z) * ratio
  emit(s, 'spark', e, applied)
  if (e.hp > 0) return
  s.stats.send('defeat')
  s.streak++
  s.streakTime = 2.2
  if (e.elite) s.vacuum = 3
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
function spells(s: Run, rate: number) {
  const {
    hero: h,
    stats: { read },
  } = s
  const closest = (p: Point, exclude = new Set<Enemy>()) =>
    s.enemies.filter((e) => e.hp > 0 && !exclude.has(e)).sort((a, b) => dist(a, p) - dist(b, p))[0]
  const ice = read('ice'),
    chain = read('chain'),
    comet = read('comet'),
    thorn = read('thorn')
  if (ice && (s.frost -= tick) <= 0) {
    const target = closest(h)
    if (target) {
      s.fields.push({ kind: 'ice', x: target.x, z: target.z, r: 2.4 + ice * 0.42, life: 3.8 })
      s.frost = 5.5 / rate
      emit(s, 'ice', target)
    }
  }
  if (comet && (s.meteor -= tick) <= 0) {
    const target = closest(h)
    if (target) {
      s.fields.push({ kind: 'comet', x: target.x, z: target.z, r: 2 + comet * 0.36, life: 0.68 })
      s.meteor = 3.9 / rate
    }
  }
  s.fields = s.fields.filter((f) => {
    f.life -= tick
    for (const e of s.enemies) {
      if (e.hp <= 0 || dist(e, f) > f.r) continue
      if (f.kind === 'ice') {
        e.slow = 0.52
        if (s.frame % 36 === 0) hit(s, e, 3 * ice, 0, 'ice')
      } else if (f.life <= 0) hit(s, e, 23 + comet * 12, 0.65, 'comet')
    }
    if (f.life <= 0 && f.kind === 'comet') emit(s, 'comet', f, f.r)
    return f.life > 0
  })
  if (chain && (s.shock -= tick) <= 0) {
    const seen = new Set<Enemy>()
    let from: Point = h
    for (let i = 0; i < chain + 2; i++) {
      const e = closest(from, seen)
      if (!e || dist(from, e) > (i === 0 ? 10 : 5.8)) break
      seen.add(e)
      s.effects.push({ kind: 'chain', x: from.x, z: from.z, end: { x: e.x, z: e.z }, value: 0 })
      hit(s, e, (8 + chain * 3) * (e.slow ? 2 : 1), 0.1, 'chain')
      from = e
    }
    if (seen.size) s.shock = 2.15 / rate
  }
  if (h.dash && thorn)
    for (const e of s.enemies) {
      if (e.hp > 0 && !e.cut && dist(e, h) < 1.65) {
        e.cut = 0.33
        hit(s, e, 22 * thorn, 0.67, 'thorn')
      }
    }
}
function attacks(s: Run) {
  const {
    hero: h,
    stats: { read },
  } = s
  s.fire -= tick
  s.pulse -= tick
  const rate = (1 + read('haste') * 0.25) * (s.streak >= 10 ? 1.4 : 1)
  if (s.fire <= 0 && s.enemies.length) {
    const targets = s.enemies.slice().sort((a, b) => dist(h, a) - dist(h, b))
    for (let i = 0; i < read('bolt'); i++) {
      const target = targets[i % targets.length]
      const angle = Math.atan2(target.x - h.x, target.z - h.z)
      s.shots.push({ x: h.x, z: h.z, vx: Math.sin(angle) * 17, vz: Math.cos(angle) * 17, life: 1.55 })
    }
    s.fire = 0.52 / rate
    emit(s, 'shot', h)
  }
  s.shots = s.shots.filter((b) => {
    b.x += b.vx * tick
    b.z += b.vz * tick
    b.life -= tick
    const target = s.enemies.find((e) => e.hp > 0 && dist(b, e) < creatures[e.kind].radius + 0.2)
    if (target) hit(s, target, 12, 0.22, 'bolt')
    return !target && b.life > 0
  })
  const nova = read('nova'),
    pulse = nova && s.pulse <= 0,
    range = 3.1 + nova * 0.55
  if (pulse) {
    emit(s, 'nova', h, range)
    s.pulse = 3.5 / rate
    s.meteor = 0
  }
  const wisps = Array.from({ length: read('wisp') }, (_, i) => orbit(s, i))
  for (const e of s.enemies) {
    if (e.hp > 0 && pulse && dist(e, h) <= range) hit(s, e, 10 + 6 * nova, 1, 'nova')
    if (e.hp > 0 && !e.burn && wisps.some((p) => dist(e, p) < creatures[e.kind].radius + 0.4)) {
      hit(s, e, 14, 0.45, 'wisp')
      e.burn = 0.23
    }
  }
  spells(s, rate)
  s.enemies = s.enemies.filter((e) => e.hp > 0)
}
function gather(s: Run) {
  for (const w of s.wells)
    if (!w.used && dist(w, s.hero) < 1.7) {
      w.used = true
      s.rerolls++
      s.vacuum = 4
      s.stats.send('collect', s.stats.read('cost') - Math.min(s.stats.read('cost'), s.stats.read('xp')))
      emit(s, 'shrine', w)
    }
  s.vacuum = Math.max(0, s.vacuum - tick)
  const reach = s.vacuum ? 100 : 2.3 + 1.5 * s.stats.read('magnet')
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
export function step(s: Run, input: Input) {
  if (s.mode === 'ready' && (input.x || input.z || input.dash)) s.mode = 'play'
  if (s.mode !== 'play') return
  s.frame++
  s.stats.run.advanceToTick(Math.round((s.frame * 1e6) / 60))
  s.streakTime = Math.max(0, s.streakTime - tick)
  if (!s.streakTime) s.streak = 0
  move(s, input)
  director(s)
  pursue(s)
  if (s.mode === 'play') attacks(s)
  if (s.mode === 'play') gather(s)
}
