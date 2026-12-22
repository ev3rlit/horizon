import { tale, type Order, type Tale, type Painting } from './tale'
import { distance } from './grid'
import { type Charm } from './journey'

export type Style = 'idle' | 'repeat' | 'brush' | 'read' | 'ridge'
export type Decision = Order | { choice: number; revision: number }
export function apply(t: Tale, d: Decision) {
  if ('choice' in d) return t.choose(d.choice, d.revision)
  return !!t.play(d)
}
const remaining = (s: Painting) => s.figures.reduce((n, f) => n + f.hp, 0)
function utility(t: Tale, order: Order) {
  const s = t.preview(order)!.end
  const trapped = s.marks.filter((m) => m.cells.includes(s.at)).reduce((n, m) => n + m.power, 0)
  const gap = Math.min(6, ...s.figures.map((f) => distance(s.at, f.at)))
  return (
    (s.hp > 0 ? 0 : -1000) +
    s.hp * 3.4 -
    remaining(s) * 1.7 -
    s.figures.length * 3.5 +
    s.ink * 0.52 +
    s.figures.filter((f) => f.thorn).length * 1.8 -
    trapped * 0.1 -
    gap * 0.39
  )
}
const rank: Record<Charm, number> = {
  cut: 4,
  step: 1,
  echo: 5,
  cinnabar: 5,
  dew: 2,
  thorn: 4,
  brush: 1,
  silk: 3,
}
export function decide(t: Tale, style: Style): Decision {
  const s = t.state
  if (s.phase === 'cleared') {
    const [a, b] = s.offers
    const hurt = t.hero.read('Health') <= 7
    const extra = t.hero.read('Ink') < 2
    const choice =
      style === 'ridge'
        ? 1
        : style === 'read' && rank[b.charm] + (extra ? 1 : 0) > rank[a.charm] + (hurt ? 2 : 0)
          ? 1
          : 0
    return { choice, revision: s.revision }
  }
  const available = t.options()
  const rest = available.find((m) => m.action === 'rest')!
  if (style === 'idle') return rest
  if (style === 'repeat') return available.find((m) => m.action === 'across') ?? rest
  if (style === 'brush') {
    const cuts = available.filter((m) => m.action === 'cut')
    const walks = available.filter((m) => m.action === 'step')
    const near = (at: number) => Math.min(...s.foes.map((f) => distance(f.at, at)))
    return cuts[0] ?? walks.sort((a, b) => near(a.cell) - near(b.cell))[0] ?? rest
  }
  return available.map((d) => ({ d, score: utility(t, d) })).sort((a, b) => b.score - a.score)[0].d
}
export function journey(seed: number, style: Style) {
  const t = tale(undefined, seed),
    s = t.state
  // With no action the clock and the random cursor are stationary. The idle
  // policy below explicitly yields each turn by grinding ink to see a defeat.
  const idle = t.run.snapshot()
  for (let frame = 0; frame < 120; frame++) t.paint()
  if (JSON.stringify(idle) !== JSON.stringify(t.run.snapshot())) throw Error('Idle advanced the world')
  const inputs: Decision[] = []
  const pages: unknown[] = []
  try {
    for (let i = 0; i < 96; i++) {
      const next = decide(t, style)
      inputs.push(next)
      if (!apply(t, next)) throw Error('rejected ' + JSON.stringify(next))
      if (s.phase === 'cleared' || s.phase === 'dead' || s.phase === 'won') {
        pages.push({
          chapter: s.route.length + 1,
          turn: s.turn - 1,
          hp: t.hero.read('Health'),
          ink: t.hero.read('Ink'),
          remaining: remaining(t.paint()),
          received: s.received,
        })
        if (s.phase !== 'cleared') break
      }
    }
    if (s.phase !== 'dead' && s.phase !== 'won') throw Error('No ending for ' + seed + ' ' + style)
    return {
      seed,
      style,
      idleFrames: 120,
      outcome: s.phase,
      cause: s.cause,
      moves: s.moves,
      health: t.hero.read('Health'),
      ink: t.hero.read('Ink'),
      chapter: s.route.length + 1,
      kills: s.kills,
      folds: s.folds,
      damage: s.received,
      cursor: t.api.randomCursor,
      route: s.route,
      pages,
      inputs,
    }
  } finally {
    t.run.dispose()
  }
}
