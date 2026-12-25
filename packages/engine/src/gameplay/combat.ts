import { z } from 'zod'
import {
  above,
  attempt,
  bounds,
  component,
  compose,
  deadline,
  declares,
  defineFeatureResult,
  duration,
  detail,
  reason,
  emit,
  ensure,
  entity,
  equals,
  err,
  event,
  field,
  gameSchema,
  gameTick,
  integerInput,
  issue,
  matching,
  ok,
  payload,
  ref,
  refersTo,
  rule,
  set,
  symbols,
  system,
  targeted,
  when,
  type SourcePath,
} from '../composition/index.js'
import { emits, plugin, provides, raises, reads, writes } from '../plugins/index.js'
import { ability, cooldown, damage, spend } from './ability.js'

const id = gameSchema.shape.entities.element.shape.id
const positive = z.int().positive()

export function vitality(health: number, shielded = false) {
  const up = field('up', integerInput(0, 1))
  return compose(
    component('health', health, bounds(0, health)),
    component('shield', shielded ? 1 : 0, bounds(0, 1)),
    rule('shield', when(targeted(event('shield', up)), set('shield', payload(up)))),
  )
}

export const energyPool = (capacity: number) =>
  compose(
    component('energy', capacity, bounds(0, capacity)),
    component('readyAt', 0),
    rule('rest', when(targeted(event('rest')), set('energy', capacity))),
    rule('ready', when(deadline(ref('readyAt')), emit('ready', gameTick()))),
  )

const character = z
  .strictObject({
    id: id.meta(symbols(declares('combat.actor', 'energy'))),
    health: positive,
    shielded: z.boolean().default(false),
    energy: positive.optional(),
  })
  .describe('Health and shield, optionally an energy pool and a shared recovery clock.')

export const combatant = defineFeatureResult(
  character,
  ({ id, health, shielded, energy }) =>
    ok(entity(id, vitality(health, shielded), energy === undefined ? [] : energyPool(energy))),
  {
    sourcePath(path) {
      if (path[2] === 'components')
        return [path[3] === 0 ? 'health' : path[3] === 1 ? 'shielded' : 'energy']
      if (path[2] === 'rules') return [path[3] === 0 ? 'shielded' : 'energy']
      return ['id']
    },
  },
)

const attack = z
  .strictObject({
    id: id.describe('Unique event and system name. The names rest and shield belong to combatants.'),
    actor: id.meta(symbols(refersTo('combat.actor'))),
    cost: positive,
    damage: positive,
    cooldown: z
      .string()
      .min(1)
      .max(128)
      .describe('A positive Go duration in whole microseconds, up to 24h.'),
  })
  .describe('Apply one hit to the addressed target and charge the actor on success.')

// Paths enter the system, its single rule, then atomic → sequence. A bad
// actor reference inside a payment must point back to the actor id, while
// the refusal itself explains the authored cost or cooldown.
function origin(path: SourcePath): SourcePath {
  const step = path[9]
  if (path[2] !== 'rules' || path[4] !== 'effects' || typeof step !== 'number') return ['id']
  if (step === 0) return ['actor']
  if (step === 1 || step === 2) {
    if (path.includes('condition') || path.includes('target')) return ['actor']
    return [step === 1 ? 'cooldown' : 'cost']
  }
  if (step === 4) return ['damage']
  return ['id']
}

export const strike = defineFeatureResult(
  attack,
  ({ id, actor, cost, damage: power, cooldown: text }) => {
    if (id === 'shield' || id === 'rest')
      return err(
        issue('ability.event', {
          kind: 'rejection',
          phase: 'compile',
          path: ['id'],
          context: { id },
          message: '이미 사용하는 개체 명령과 다른 이벤트 이름을 지정하세요.',
        }),
      )
    const delay = attempt(() => duration(text), 'compile', 'time.duration')
    if (!delay.ok || !delay.value)
      return err(
        issue('ability.duration', {
          kind: 'rejection',
          phase: 'compile',
          path: ['cooldown'],
          context: { value: text },
          ...(!delay.ok && { cause: delay.error }),
          message: '재사용 대기 시간은 1µs 이상 24h 이하의 정수 마이크로초로 지정하세요.',
        }),
      )
    return ok(
      system(
        id,
        matching('health', 'shield'),
        rule(
          'strike',
          when(
            targeted(event(id)),
            ability(
              ensure(
                above(ref(actor, 'health'), 0),
                reason('actor.depleted', detail('health', ref(actor, 'health'))),
              ),
              cooldown(ref(actor, 'readyAt'), delay.value),
              spend(ref(actor, 'energy'), cost),
              ensure(
                equals(ref('shield'), 0),
                reason('target.shielded', detail('shield', ref('shield'))),
              ),
              damage(ref('health'), power),
              emit('contact', ref('health')),
            ),
          ),
        ),
      ),
    )
  },
  { sourcePath: origin },
)

export const abilities = plugin(
  'gameplay.abilities',
  1,
  provides(
    'combatant',
    combatant,
    reads('readyAt'),
    writes('health', 'shield', 'energy', 'readyAt'),
    emits('ready'),
  ),
  provides(
    'strike',
    strike,
    reads('health', 'shield', 'energy', 'readyAt'),
    writes('health', 'energy', 'readyAt'),
    emits('contact'),
    raises(
      'ability.event',
      'actor.depleted',
      'ability.cooldown',
      'ability.duration',
      'ability.cost',
      'ability.resource',
      'target.shielded',
      'target.depleted',
      'ability.damage',
    ),
  ),
)
