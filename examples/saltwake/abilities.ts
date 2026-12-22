import { spells as s } from 'everlight-engine/gameplay'
import { bellPrice, returnSeconds } from './content'

const refresh = s.stack({ by: 'target', maximum: 1, overflow: 'Refresh' })
const Split = s.effect(
  'Split',
  s.duration(s.seconds(3)),
  s.change('Plate', -4),
  s.grantTag('Hull.Sundered'),
  refresh,
)
const Cinder = s.effect(
  'Cinder',
  s.duration(s.seconds(2)),
  s.every(s.milliseconds(500), s.damage(3)),
  s.stack({ by: s.source, maximum: 1, overflow: 'Refresh', periodReset: 'Never' }),
  s.grantTag('Deck.Burning'),
  s.cue('Deck.Sparks'),
)
export const Pierce = s.compose(s.impact, 'Pierce', s.append(s.apply(s.target(), Split)))
export const Ignite = s.compose(s.impact, 'Ignite', s.append(s.apply(s.target(), Cinder)))

export const Return = s.effect(
  'Return',
  s.duration(s.seconds(returnSeconds)),
  s.change('Flow', -2.35),
  s.grantTag('Tide.Returning'),
  s.cue('Tide.Crest'),
)
const Rest = s.effect('Rest', s.duration(s.seconds(4)), s.grantTag('Cooldown.Bell'))
export const Exposed = s.effect(
  'Exposed',
  s.duration(s.seconds(4)),
  s.change('Plate', -14),
  refresh,
  s.grantTag('Crown.Broken'),
  s.cue('Crown.Break'),
)
export const Ring = s.ability(
  'Ring',
  s.commit('Sound', s.pay(s.cost('Echo', bellPrice)), { cooldown: Rest }),
  s.apply(s.target(), Return),
)

export const loadout = {
  attacks: [Pierce, Ignite],
  effects: [Return, Rest, Split, Exposed, Cinder],
  action: Ring,
}
