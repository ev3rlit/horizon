import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { autoDraft } from './cards'
import { shieldRules } from './grimoire'
import { hz } from './gas'
import { champion, combatRules } from './battle'
import { next, open, resume, start } from './journey'
import { nodeCount } from './spell'

const [seed = 1001, rounds = 20, count = 6] = process.argv.slice(2).map(Number)
if (
  !Number.isSafeInteger(seed) ||
  seed < 0 ||
  seed + count - 1 > 0xffffffff ||
  ![rounds, count].every((n) => Number.isSafeInteger(n) && n > 0)
)
  throw Error('Expected first seed, rounds, worlds')
const worlds = Array.from({ length: count }, (_, i) => ({
  journey: start(seed + i),
  seconds: 0,
  wins: 0,
  draws: 0,
  boss: 0,
  timeouts: 0,
  limited: 0,
  high: 0,
}))
function totals() {
  return {
    battles: 0,
    frames: 0,
    units: 0,
    threeActions: 0,
    underFive: 0,
    timeout: 0,
    earlyDamage: 0,
    damage: 0,
    blocked: 0,
    skills: 0,
    passives: 0,
  }
}
const phases = { opening: totals(), developing: totals(), late: totals(), overall: totals() }
const started = performance.now()
for (let i = 1; i <= rounds; i++) {
  // The same compiled plan, different actors, clocks and pending casts.
  const battles = worlds.map((w) => open(w.journey))
  try {
    let tick = 0
    const opening = battles.map(() => 0)
    while (battles.map((b) => b.tick()).some(Boolean)) {
      if (++tick === hz * 2)
        for (const [index, b] of battles.entries())
          opening[index] = b.fighters.reduce((n, u) => n + u.stats.damage, 0)
    }
    for (const [k, world] of worlds.entries()) {
      const j = world.journey
      const fight = battles[k]
      const result = fight.result()
      for (const f of fight.fighters) {
        assert.equal(f.hp, f.body.actor.read('Health'))
        const shield = f.body.actor.read('Ward'),
          limit = f.body.actor.read('WardLimit')
        assert.ok(f.received <= shieldRules.supportLimit)
        assert.ok(shield >= 0 && shield <= limit && f.recharged <= limit)
        assert.ok(Number.isFinite(f.x + f.z + f.hp))
        assert.equal(
          f.stats.damage,
          f.meters.reduce((n, m) => n + m.damage, 0),
        )
      }
      for (const out of [
        phases.overall,
        i <= 6 ? phases.opening : i <= 24 ? phases.developing : phases.late,
      ]) {
        out.battles++
        out.frames += result.frame
        out.underFive += Number(result.frame < 5 * hz)
        out.timeout += Number(result.frame === combatRules.frames)
        out.earlyDamage += opening[k]
        for (const unit of result.units) {
          out.units++
          out.threeActions += Number(unit.attacks + unit.skill.activations >= 3)
          out.damage += unit.damage
          out.skills += unit.skill.activations
          out.passives += unit.passive.activations
          out.blocked += unit.blocked
        }
      }
      world.seconds += result.frame / hz
      world.wins += Number(result.outcome === 'dawn')
      world.draws += Number(result.outcome === 'draw')
      world.boss += Number(champion(i) && result.outcome === 'dawn')
      world.timeouts += Number(result.frame === combatRules.frames)
      world.limited += result.denied
      world.high = Math.max(world.high, ...result.units.map((u) => u.damage))
      world.journey = next(j, result, autoDraft(j.log.seed, i, 'dawn', j.party.dawn))
    }
  } finally {
    for (const b of battles) b.dispose()
  }
}
if (process.env.SPELLIMALS_RECORDS) await mkdir(process.env.SPELLIMALS_RECORDS, { recursive: true })
const results = []
for (const { journey: j, ...summary } of worlds) {
  assert.deepEqual(resume(JSON.parse(JSON.stringify(j.log))), j)
  if (process.env.SPELLIMALS_RECORDS)
    await writeFile(process.env.SPELLIMALS_RECORDS + '/' + j.log.seed + '.json', JSON.stringify(j.log))
  results.push({
    seed: j.log.seed,
    ...summary,
    seconds: Math.round(summary.seconds),
    units: j.party.dawn.units.length,
    nodes: Math.max(...j.party.dawn.units.map((u) => nodeCount(u.spell))),
    rules: j.party.dawn.rules,
  })
}
console.log(
  JSON.stringify({ rounds, phases, elapsedMs: Math.round(performance.now() - started), results }, null, 2),
)
