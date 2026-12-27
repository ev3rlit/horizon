import {
  after,
  atLeast,
  component,
  divide,
  emit,
  EngineFault,
  ensure,
  entity,
  event,
  increment,
  payload,
  ref,
  seconds,
  sequence,
  when,
  type Simulation,
} from '../../packages/engine/src/composition/index.js'
import { command, compileDomain, domain } from '../../packages/engine/src/domains/index.js'

export const hp = ref('Scout', 'hp')
export const recoveryRatio = 0.8
const recovered = atLeast(divide(hp, ref('Scout', 'maxHp')), recoveryRatio)
export const methods = {
  potion: { resource: 'potions', amount: 30 },
  spell: { resource: 'mana', amount: 40 },
} as const
export type Method = keyof typeof methods

const heal = (method: Method) => {
  const { resource, amount } = methods[method]
  const cost = ref('Scout', resource)
  return when(
    event(method),
    sequence(
      ensure(atLeast(cost, 1), 'empty'),
      increment(cost, -1),
      emit('consumed', cost),
      increment(hp, amount),
      emit('healed', hp),
    ),
  )
}

/** Link the domain once for both direct actions and delegated plans. */
export function compileRecovery({ initial = 50, maxHp = 100, potions = 1 } = {}) {
  if (maxHp <= 0 || !Number.isSafeInteger(potions) || potions < 0) throw new RangeError('scout')
  const world = compileDomain(
    domain(
      entity(
        'Scout',
        component('hp', initial),
        component('maxHp', maxHp),
        component('mana', 1),
        component('potions', potions),
        heal('potion'),
        heal('spell'),
        when(event('change'), increment(hp, payload())),
        when(
          event('delayed'),
          after(seconds(1), sequence(increment(hp, 30), emit('resolved', payload()))),
        ),
      ),
      command('potion', 'potion', 'Scout'),
      command('spell', 'spell', 'Scout'),
    ),
  )
  const goal = world.game.predicate('Scout', recovered)
  if (!goal.ok) throw new EngineFault(goal.error)
  const predicate = goal.value
  function satisfied(source: Simulation) {
    const result = predicate.evaluate(source)
    if (!result.ok) throw new EngineFault(result.error)
    return result.value
  }

  return { world, predicate, satisfied }
}

/** Use only the domain so the same control runs on a build predating Interface. */
export function directScout(initial = 50, maxHp = 100, potions = 1) {
  const { world, satisfied } = compileRecovery({ initial, maxHp, potions })
  const { run, act } = world.create()
  const snapshot = () => ({
    hp: run.read(hp),
    potions: run.read(ref('Scout', 'potions')),
    satisfied: satisfied(run),
  })
  try {
    const command = act('potion')
    const immediate = snapshot()
    run.advanceTo(1)
    run.send('change', -10)
    return { command, immediate, final: snapshot() }
  } finally {
    run.dispose()
  }
}
