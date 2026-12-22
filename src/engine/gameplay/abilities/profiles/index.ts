import { fail, freeze } from '../contracts.js'
import type {
  CalculationExtensions,
  ResourceSpendRegistration,
  CompensationRegistration,
  ExecutionRegistration,
  RuleRegistration,
  MagnitudeRegistration,
} from '../extensions.js'
import type { AbilityRegistration } from '../runtime.js'
import { fields, bool, configured } from './parameters.js'
import { planBonusThenBase } from './bonus.js'
import { reciprocal, tagCount } from './magnitudes.js'
import { amountExecution, health, mitigation } from './combat.js'
import { eventEffect } from './reaction.js'
export { consume, consumeUpTo, planBonusThenBase } from './bonus.js'
export type { Consumption } from './bonus.js'
export const GAS_PROFILES = Object.freeze([
  'gas.attribute-reciprocal',
  'gas.tag-count',
  'gas.bonus-then-base',
  'gas.damage',
  'gas.heal',
  'gas.damage-mitigation',
  'gas.health',
  'gas.event-effect',
] as const)
export type GasProfile = (typeof GAS_PROFILES)[number]
/** Empty by default: importing this module does not alter any session or registry. */
export function createGasProfiles(selected: readonly GasProfile[] = []): {
  extensions: CalculationExtensions
  abilities: Readonly<Record<string, AbilityRegistration>>
} {
  if (new Set(selected).size !== selected.length) fail('DuplicateProfile')
  const magnitudes: Record<string, MagnitudeRegistration> = {},
    executions: Record<string, ExecutionRegistration> = {},
    rules: Record<string, RuleRegistration> = {},
    spending: Record<string, ResourceSpendRegistration> = {},
    compensations: Record<string, CompensationRegistration> = {},
    abilities: Record<string, AbilityRegistration> = {}
  for (const id of selected) {
    switch (id) {
      case 'gas.attribute-reciprocal':
        magnitudes[id] = reciprocal()
        break
      case 'gas.tag-count':
        magnitudes[id] = tagCount()
        break
      case 'gas.damage':
        executions[id] = amountExecution('damage')
        break
      case 'gas.heal':
        executions[id] = amountExecution('heal')
        break
      case 'gas.damage-mitigation':
        rules[id] = mitigation()
        break
      case 'gas.health':
        rules[id] = health()
        break
      case 'gas.event-effect':
        abilities[id] = eventEffect()
        break
      case 'gas.bonus-then-base': {
        spending[id] = {
          validate: (p) => fields(p, []),
          plan: (c) => planBonusThenBase(c.resources, c.requested),
        }
        const config = configured((p) => {
          fields(p, ['removeCooldown'])
          return { removeCooldown: bool(p, 'removeCooldown') }
        })
        compensations['gas.restore-contributions'] = {
          validate: (p) => {
            config(p)
          },
          plan: (c) => ({
            base: c.remainingBase,
            contributions: c.remainingContributions,
            removeCooldown: config(c.parameters).removeCooldown && c.cooldownAvailable,
          }),
        }
        break
      }
      default:
        fail('UnknownProfile', id)
    }
  }
  return freeze({
    extensions: { magnitudes, executions, rules, spending, compensations },
    abilities,
  })
}
