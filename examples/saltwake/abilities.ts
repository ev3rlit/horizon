import { attributeSet, spells as s, type GameplayContent } from 'everlight-engine/gameplay'
import { bellPrice, returnSeconds, buildings, emplacements, lanes } from './content'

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

const trade = (id: string, silver: number) =>
  s.ability(id, s.commit('Buy', s.pay(s.cost('Silver', silver))), s.cue('Harbor.Paid'))
const trades = buildings.flatMap((k) => [
  trade('Build.' + k, emplacements[k].cost),
  trade('Upgrade.' + k, emplacements[k].upgrade),
])
const defenses = [0, 1].flatMap((tier) => [
  s.effect(
    emplacements.lens.aura.effect + '.T' + tier,
    s.permanent(),
    s.grantTag('Lens.Active'),
    s.change('Power', emplacements.lens.power[tier]),
    s.change('Reach', emplacements.lens.aura.range[tier]),
  ),
  ...buildings
    .filter((k) => 'attack' in emplacements[k])
    .map((k) =>
      s.effect(
        'Reload.' + k + '.T' + tier,
        s.duration(s.seconds(emplacements[k].delay[tier])),
        s.change('Busy', 1),
      ),
    ),
])
export const rules: GameplayContent = {
  ...s.catalog(
    s.impact,
    Pierce,
    Ignite,
    attributeSet(
      'Lantern',
      { id: 'Health', base: 8, min: 0, max: 8 },
      { id: 'Echo', base: 3, min: 0, max: 6 },
      { id: 'Silver', base: 98, min: 0 },
    ),
    attributeSet('Current', { id: 'Flow', base: 1 }),
    attributeSet('Hull', { id: 'Health', base: 1, min: 0 }, { id: 'Plate', base: 0, min: 0 }),
    attributeSet(
      'Defense',
      { id: 'Power', base: 0, min: 0 },
      { id: 'Reach', base: 0, min: 0 },
      { id: 'Busy', base: 0 },
    ),
    Return,
    Rest,
    Split,
    Exposed,
    Cinder,
    ...defenses,
    Ring,
    ...trades,
  ),
  actors: [
    {
      id: 'Beacon',
      attributes: ['Lantern'],
      grants: [Ring.id, s.impact.id, ...trades.map((t) => t.id)],
    },
    ...lanes.map((id) => ({ id, attributes: ['Current'] })),
  ],
}
