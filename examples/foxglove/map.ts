import { meadow, bonds, upgrades, type Skill } from './rules'
import type { Run, Point } from './game'

export function synergy(s: Run, k?: Skill) {
  const has = (key: Skill) => s.stats.read(key) > 0 || k === key
  return bonds
    .filter((b) => (!k || k === b.a || k === b.b) && has(b.a) && has(b.b))
    .map((b) => b.name + ' · ' + b.text)
    .join(' / ')
}
export function guide() {
  return bonds
    .map((b) => `${upgrades[b.a].title} + ${upgrades[b.b].title} → ${b.name} · ${b.text}`)
    .join('<br>')
}
export function chart(s: Run) {
  const point = (p: Point, kind: string) =>
    `<i class="${kind}" style="left:${50 + (p.x / meadow.x) * 50}%;top:${50 + (p.z / meadow.z) * 50}%"></i>`
  return (
    s.wells.map((w) => point(w, w.used ? 'spent' : 'well')).join('') +
    s.enemies
      .filter((e) => e.kind === 'elder' || e.elite)
      .map((e) => point(e, 'danger'))
      .join('') +
    point(s.hero, 'player')
  )
}
