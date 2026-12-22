import { compileGame } from '../../src/engine/composition/index.js'
import {
  AbilityRuntime,
  attributeSet,
  gameplay,
  spells,
  type AbilitySystem,
} from '../../src/engine/gameplay/index.js'
import { AncientFireRitual, FireRitual } from './ritual.js'

export const module = AbilityRuntime.processor()
export const options = { processors: [module] }

const body = (side: string, x: number | string) => ({
  side,
  center: [x, 0, 0] as const,
  radius: 0.5,
  alive: 'Health',
})
const grants = [FireRitual.id, AncientFireRitual.id]
export const Silence = spells.effect(
  'Silence',
  spells.duration(spells.seconds(2)),
  spells.grantTag('State.Silenced'),
)

export function arena(mana = 40, health = 200) {
  const definitions = [
    attributeSet(
      'Stats',
      { id: 'Health', base: health, min: 0 },
      { id: 'Mana', base: mana, min: 0 },
      { id: 'X', base: 14 },
    ),
  ]
  const actors = [
    { id: 'Mage', attributes: ['Stats'], body: body('Blue', 0), grants },
    { id: 'Ogre', attributes: ['Stats'], body: body('Red', 10) },
    { id: 'Scout', attributes: ['Stats'], body: body('Red', 'X') },
    { id: 'Guard', attributes: ['Stats'], body: body('Red', 16) },
    { id: 'Ally', attributes: ['Stats'], body: body('Blue', 11) },
  ]
  return compileGame(
    gameplay(spells.install({ definitions, actors }, Silence, FireRitual, AncientFireRitual)),
    options,
  )
}
export function cast(mage: AbilitySystem, ogre: AbilitySystem, ability: spells.Ability) {
  const grant = mage.snapshot().abilities.find((row) => row.definition === ability.id)
  if (!grant) throw new Error('Missing grant ' + ability.id)
  return mage.tryActivate(grant.handle, ogre)
}
