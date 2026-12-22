import { march, type Battle } from './battle'
import { across, capacity, hz, type Command, type Role } from './company'

export const strategies = ['idle', 'watch', 'column', 'split', 'reinforce'] as const
export type Strategy = (typeof strategies)[number]
const cycle: Role[] = ['guard', 'archer', 'mage', 'guard', 'bear']

// Choose only from information shown on the field. All deployments go through
// the same treasury, capacity, cooldown and revision checks as a player's tap.
export function decide(b: Battle, style: Strategy, index: number): Command | undefined {
  const { flag, revision } = b.state
  if (style === 'idle' || (style === 'watch' && index > 0)) return
  if (style === 'reinforce') {
    for (const lane of [flag, across(flag)] as const) {
      const threat = b.units('red', lane).some((u) => u.distance > 605)
      if (threat && !b.units('blue', lane).length && !b.canRally(lane))
        return { op: 'rally', lane, revision }
    }
  }
  const role = cycle[index % cycle.length]
  if (b.canHire('blue', role)) return
  const lane =
    style === 'reinforce'
      ? (b.nextRaid()?.lane ?? flag)
      : style === 'split' && index % 2
        ? 'left'
        : 'right'
  return { op: 'send', role, lane, revision }
}
export function expedition(seed: number, chapter: number, style: Strategy) {
  const game = march(seed, chapter)
  const { state } = game
  let sent = 0,
    peak = 0,
    hits = 0,
    bridges = 0
  try {
    game.start()
    while (!game.terminal()) {
      if (game.frame() % (hz / 2) === 0) {
        const order = decide(game, style, sent)
        if (order) {
          if (!game.order(order)) throw Error('Rejected a previewed order')
          if (order.op === 'send') sent++
        }
      }
      game.tick()
      for (const e of game.events) {
        if (e.kind === 'hit') hits++
        if (e.kind === 'bridge') bridges++
      }
      game.events.length = 0
      peak = Math.max(peak, state.units.length)
      if (peak > 2 * capacity) throw Error('Formation overflow')
    }
    return {
      seed,
      chapter,
      style,
      phase: state.phase,
      elapsed: game.frame() / hz,
      blue: game.life('blue'),
      red: game.life('red'),
      sent,
      spent: state.spent,
      rallies: state.rallies,
      defeated: state.defeated,
      fallen: state.fallen,
      hits,
      bridges,
      peak,
    }
  } finally {
    game.run.dispose()
  }
}
