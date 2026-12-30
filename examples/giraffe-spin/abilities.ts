import * as c from 'everlight-engine/composition'
import { ability } from 'everlight-engine/gameplay'

// Only these discrete columns participate in an ability decision. The host
// supplies contact, landing and animation completion events, never a frame clock.
export const servingsPerAdult = 8
const mode = c.ref('Giraffe', 'mode')
const meals = c.ref('Giraffe', 'meals')
const adult = c.ref('Giraffe', 'adult')
const ready = 0,
  grazing = 1,
  chewing = 2,
  leaving = 3,
  jumping = 4,
  spinning = 5
const is = (state: number) => c.equals(mode, state)
const change = (name: string, allowed: c.Condition, next: number, ...effects: c.Effect[]) =>
  c.when(c.event(name), ability(c.ensure(allowed, 'ability.busy'), c.set(mode, next), ...effects))

export function giraffeAbilities(servings = servingsPerAdult) {
  if (!Number.isSafeInteger(servings) || servings < 1) throw RangeError('servings')
  const eating = c.or(is(grazing), is(chewing))
  const canJump = c.not(c.or(is(jumping), is(spinning)))
  return c.compileGame(
    c.game(
      c.entity(
        'Giraffe',
        c.component('mode', ready),
        c.component('meals', 0, c.bounds(0, servings)),
        c.component('adult', 0),
        change('graze', is(ready), grazing),
        change('bite', is(grazing), chewing, c.increment(meals, 1)),
        change('interrupt', eating, leaving),
        change('release', c.or(eating, is(leaving)), ready),
        change('jump', canJump, jumping),
        change('land', is(jumping), ready),
        change(
          'evolve',
          c.not(is(jumping)),
          spinning,
          c.set(adult, c.subtract(1, adult)),
          c.set(meals, c.multiply(servings, adult)),
        ),
        change('settle', is(spinning), ready),
        c.when(
          c.event('mature'),
          ability(c.ensure(c.equals(meals, servings), 'ability.busy'), c.set(adult, 1)),
        ),
      ),
    ),
  )
}

// Specialize this finite, synchronous declaration. Evaluate every reachable
// state/event pair with Everlight. Never infer guards from the animation code.
export function bakeAbilities(servings = servingsPerAdult) {
  const plan = giraffeAbilities(servings)
  const columns = [mode, meals, adult]
  const [entity] = plan.ir.entities
  if (
    plan.ir.entities.length !== 1 ||
    plan.ir.systems.length ||
    entity.components.length !== columns.length ||
    columns.some((col, i) => col.entity !== entity.id || col.component !== entity.components[i].id)
  )
    throw Error('Expected only the three giraffe state columns')
  const events = entity.rules.map(({ trigger, effects }) => {
    // Refuse timers, emissions or other effects that would be lost in a row.
    function check(steps: readonly c.Effect[]) {
      for (const step of steps) {
        if (step.kind === 'sequence' || step.kind === 'atomic') check(step.effects)
        else if (step.kind !== 'ensure' && step.kind !== 'set' && step.kind !== 'increment')
          throw Error('Unsupported ability effect: ' + step.kind)
      }
    }
    check(effects)
    if (trigger.kind !== 'event') throw Error('Expected an external ability event')
    return trigger.name
  })
  if (new Set(events).size !== events.length) throw Error('Expected distinct ability events')
  const states: number[][] = []
  const ids = new Map<string, number>()
  const remember = (values: number[]) => {
    const key = values.join(',')
    if (!ids.has(key)) {
      const [state, count, form] = values
      if (
        !values.every(Number.isInteger) ||
        state < ready ||
        state > spinning ||
        count < 0 ||
        count > servings ||
        form < 0 ||
        form > 1
      )
        throw Error('Unexpected ability state')
      ids.set(key, states.push(values) - 1)
    }
    return ids.get(key)!
  }
  const initial = plan.create()
  remember(columns.map((k) => initial.read(k)))
  initial.dispose()
  const edges: Record<string, number[]> = Object.fromEntries(events.map((name) => [name, []]))
  for (const values of states) {
    const at = plan.withInitial(columns.map((target, i) => ({ target, value: values[i] })))
    for (const name of events) {
      const run = at.create()
      try {
        const r = run.trySend(name)
        if (!r.ok && r.error.code !== 'ability.busy') throw Error(r.error.code)
        edges[name].push(r.ok ? remember(columns.map((k) => run.read(k))) : -1)
      } finally {
        run.dispose()
      }
    }
  }
  return { edges, targets: states.map((s) => s[1] / servings), adults: states.map((s) => s[2]) }
}
