import {
  accepts,
  applyDraft,
  autoDraft,
  offer,
  requiresTarget,
  sides,
  type Decision,
  type PickCard,
} from '../cards'
import type { Journey } from '../journey'

export const indices = Array.from({ length: 6 }, (_, i) => i)
export const actions = indices.flatMap((i) =>
  ['none', ...indices.map((v) => 'u' + v)].map((t) => 'h' + i + '.' + t),
)

// Mask, preview and execution must agree even when a second pick changes a spell.
export function draft({ party, log: { seed }, round }: Journey) {
  if (round < 1 || round > 4) throw Error('No draft at this round')
  const team = party.dawn
  const hand = offer(seed, round, 'dawn', team)
  const count = team.rules.cardPickCount
  for (const side of sides) {
    const { units, rules } = party[side]
    if (
      !units.length ||
      units.length > 6 ||
      units.some((u, i) => u.id !== i) ||
      rules.cardOfferCount > 6 ||
      rules.cardPickCount < 1 ||
      rules.cardPickCount > 4 ||
      rules.cardPickCount > rules.cardOfferCount
    )
      throw Error('Unsupported roster or hand')
  }
  if (hand.length < count || hand.length > 6) throw Error('Unsupported draft')
  const automatic = autoDraft(seed, round, 'dawn', team)
  const first = automatic.picks[0]
  const auto = 7 * hand.findIndex((c) => c.id === first.card) + (first.target ?? -1) + 1
  const choices: (Decision | null)[] = actions.map(() => null)
  const reasons = actions.map((_, a) => {
    const card = hand[Math.floor(a / 7)],
      slot = a % 7
    if (!card) return '빈 카드 칸'
    if (requiresTarget(card) !== (slot !== 0)) return slot ? '대상 없는 카드' : '대상이 필요함'
    if (slot && !team.units[slot - 1]) return '없는 동물'
    if (slot && !accepts(team.units[slot - 1], card)) return '맞지 않는 대상'
    const pick: PickCard = slot ? { card: card.id, target: slot - 1 } : { card: card.id }
    const picks = [pick, ...automatic.picks.filter((p) => p.card !== pick.card)].slice(0, count)
    if (picks.length !== count) return '선택 장수 부족'
    const choice = { rerolls: 0, picks }
    try {
      applyDraft(seed, round, 'dawn', team, choice)
    } catch (e) {
      if (
        e instanceof Error &&
        ['Invalid target', 'Invalid card', 'Wrong pick count'].includes(e.message)
      )
        return '원본 규칙 거부'
      throw e
    }
    choices[a] = choice
    return ''
  })
  if (!choices[auto]) throw Error('Invalid automatic draft')
  return { hand, choices, reasons, mask: choices.map(Boolean), auto }
}

export function select(options: ReturnType<typeof draft>, action: number) {
  const choice = options.choices[action]
  if (!Number.isInteger(action) || !choice) throw Error('Invalid action ' + action)
  return choice
}
