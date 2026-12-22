import {
  ability,
  apply,
  assetTag,
  callerChange,
  cue,
  effect,
  named,
  target,
  unlessTargetHas,
} from './builders.js'

// A hit tests protection both when the cast starts and when it lands.
// The host supplies the signed change and its spatial contact information.
const vulnerable = unlessTargetHas('State.Invulnerable')
export const contactDamage = effect(
  'Impact.Damage',
  assetTag('Damage.Contact'),
  vulnerable,
  callerChange('Health', 'Impact.Change', { maximum: 0 }),
  cue('Impact.Contact'),
)
export const impact = ability(
  'Impact',
  assetTag('Attack.Contact'),
  vulnerable,
  named('Contact', apply(target(), contactDamage)),
)
