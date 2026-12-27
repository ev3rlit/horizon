import type { Report } from '../battle'
import { cards, type Decision } from '../cards'
import { next, replay, simulate, start, verdict, type Journey } from '../journey'
import { draft, select } from './draft'
import { reward } from './task'

export function describe(game: Journey, decision: Decision) {
  return decision.picks
    .map(({ card, target }) => {
      const label = cards.get(card)!.title
      return target === undefined ? label : label + ' · ' + game.party.dawn.units[target].name
    })
    .join(' → ')
}

// Only the first pick at the fork differs by intention. Every subsequent action
// must be chosen again for its own roster and hand, including automatic fillers.
function branch(origin: Journey, action: number) {
  const fork = replay(origin.log)
  const choice = select(draft(fork), action)
  let game = next(fork, simulate(fork), choice)
  const outcomes = []
  while (true) {
    const report = simulate(game)
    outcomes.push({ round: game.round, reward: reward(game.round, report.outcome), ...verdict(report) })
    if (game.round === 5)
      return {
        action,
        choice: describe(fork, choice),
        log: game.log,
        party: game.party,
        verdict: verdict(report),
        outcomes,
      }
    const options = draft(game)
    game = next(game, report, select(options, options.auto))
  }
}

export async function compare(
  seed: number,
  suggest: (game: Journey, report: Report) => Promise<number>,
) {
  let game = start(seed)
  while (game.round <= 4) {
    const report = simulate(game)
    const options = draft(game)
    const action = await suggest(game, report)
    select(options, action)
    if (action !== options.auto) {
      return {
        seed,
        round: game.round,
        hand: options.hand.map((c) => c.title),
        common: game.log,
        auto: branch(game, options.auto),
        alternative: branch(game, action),
      }
    }
    game = next(game, report, select(options, options.auto))
  }
  return null
}

export type Fork = Awaited<ReturnType<typeof compare>>
