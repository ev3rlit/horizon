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
export function chart(map: HTMLElement, s: Run) {
  let index = 0
  function point(p: Point, kind: string) {
    const node =
      (map.children[index++] as HTMLElement | undefined) ?? map.appendChild(document.createElement('i'))
    if (node.className !== kind) node.className = kind
    node.style.left = 50 + (p.x / meadow.x) * 50 + '%'
    node.style.top = 50 + (p.z / meadow.z) * 50 + '%'
  }
  for (const w of s.wells) point(w, w.used ? 'spent' : 'well')
  for (const e of s.enemies) if (e.kind === 'elder' || e.elite) point(e, 'danger')
  point(s.hero, 'player')
  while (map.childElementCount > index) map.lastElementChild!.remove()
}
