import { createRun, choose, dist, step, type Run } from './game'
import { bonds, skills, type Skill } from './rules'

// Choose only a visible card. "Idle" accepts the first card to unblock the clock.
function respond(s: Run) {
  const { read } = s.stats
  const rank = (k: Skill) => {
    if (k === 'heart' && read('hp') < read('capacity') * 0.6) return 100
    if (bonds.some(({ a, b }) => !read(k) && ((k === a && read(b)) || (k === b && read(a))))) return 90
    return (
      20 -
      (
        [
          'bolt',
          'power',
          'haste',
          'chain',
          'ice',
          'wisp',
          'shell',
          'thorn',
          'nova',
          'comet',
          'magnet',
          'heart',
        ] as Skill[]
      ).indexOf(k)
    )
  }
  return [...s.choices].sort((a, b) => rank(b) - rank(a))[0]
}
function trial(seed: number, policy: 'idle' | 'repeat' | 'react') {
  const s = createRun(seed)
  s.mode = 'play'
  let damage = 0,
    blocks = 0,
    dashes = 0,
    peak = 0,
    healed = 0
  const choices: Skill[] = []
  for (let i = 0; i < 14400 && s.mode === 'play'; i++) {
    const dash =
      policy === 'react' &&
      !s.hero.cooldown &&
      ((s.warning > 0 && s.warning < 0.28 && dist(s.target, s.hero) < 2.65) ||
        s.enemies.some((e) => dist(s.hero, e) < 1.08) ||
        s.seeds.some((e) => dist(s.hero, e) < 0.9))
    step(
      s,
      policy === 'idle'
        ? { x: 0, z: 0, dash: false }
        : { x: Math.cos(i / 111), z: Math.sin(i / 111), dash },
    )
    while ((s as Run).mode === 'choose') {
      const k = policy === 'react' ? respond(s) : s.choices[0]
      choices.push(k)
      choose(s, k)
    }
    for (const e of s.effects) {
      if (e.kind === 'hurt') damage += e.value
      if (e.kind === 'block') blocks++
      if (e.kind === 'dash') dashes++
      if (e.kind === 'heal') healed++
    }
    peak = Math.max(peak, s.enemies.length)
    s.effects.length = 0
  }
  const { read } = s.stats
  const result = {
    seed,
    policy,
    mode: s.mode as string,
    frame: s.frame,
    wave: s.wave + 1,
    kills: read('kills'),
    hp: read('hp'),
    level: read('level'),
    xp: read('xp'),
    rerolls: s.rerolls,
    damage,
    blocks,
    dashes,
    healingGems: healed,
    peak,
    shrines: s.wells.filter((w) => w.used).length,
    skills: Object.fromEntries(skills.filter((k) => read(k)).map((k) => [k, read(k)])),
    pairs: bonds.filter(({ a, b }) => read(a) && read(b)).map(({ name }) => name),
    choices,
  }
  s.stats.run.dispose()
  return result
}
const seeds = Array.from({ length: 12 }, (_, i) => 41 + i)
console.log(
  JSON.stringify(
    seeds.flatMap((seed) => (['idle', 'repeat', 'react'] as const).map((k) => trial(seed, k))),
    null,
    2,
  ),
)
