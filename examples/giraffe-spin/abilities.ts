import * as bundle from 'everlight-engine/bundle'
import * as game from 'everlight-engine/bundle/game'
import * as composition from 'everlight-engine/composition'
import * as gameplay from 'everlight-engine/gameplay'
import { read } from './selection.ts'

// Only these discrete columns participate in an ability decision. The host
// supplies contact, landing and animation completion events, never a frame clock.
export const servingsPerAdult = 8
const mode = composition.ref('Giraffe', 'mode')
const meals = composition.ref('Giraffe', 'meals')
const adult = composition.ref('Giraffe', 'adult')
const ready = 0,
  grazing = 1,
  chewing = 2,
  leaving = 3,
  jumping = 4,
  spinning = 5
const is = (state: number) => composition.equals(mode, state)
const change = (
  name: string,
  allowed: composition.Condition,
  next: number,
  ...effects: composition.Effect[]
) =>
  composition.when(
    composition.event(name),
    gameplay.ability(
      composition.ensure(allowed, 'ability.busy'),
      composition.set(mode, next),
      ...effects,
    ),
  )

export function abilityGame(servings = servingsPerAdult) {
  if (!Number.isSafeInteger(servings) || servings < 1) throw RangeError('servings')
  const eating = composition.or(is(grazing), is(chewing))
  const canJump = composition.not(composition.or(is(jumping), is(spinning)))
  return composition.game(
    composition.entity(
      'Giraffe',
      composition.component('mode', ready),
      composition.component('meals', 0, composition.bounds(0, servings)),
      composition.component('adult', 0),
      change('graze', is(ready), grazing),
      change('bite', is(grazing), chewing, composition.increment(meals, 1)),
      change('interrupt', eating, leaving),
      change('release', composition.or(eating, is(leaving)), ready),
      change('jump', canJump, jumping),
      change('land', is(jumping), ready),
      change(
        'evolve',
        composition.not(is(jumping)),
        spinning,
        composition.set(adult, composition.subtract(1, adult)),
        composition.set(meals, composition.multiply(servings, adult)),
      ),
      change('settle', is(spinning), ready),
      composition.when(
        composition.event('mature'),
        gameplay.ability(
          composition.ensure(composition.equals(meals, servings), 'ability.busy'),
          composition.set(adult, 1),
        ),
      ),
    ),
  )
}

// Keep the original game for independent replay and for comparison with the
// build-time selection. Both paths start at the same declaration.
export function giraffeAbilities(servings = servingsPerAdult) {
  return composition.compileGame(abilityGame(servings))
}

const columns = [mode, meals, adult]
type GamePlan = ReturnType<typeof composition.compileGame>

export function abilitySelection(source: composition.Game) {
  const part = 'animal'
  const events = source.entities.flatMap((entity) =>
    entity.rules.flatMap(({ trigger }) =>
      trigger.kind === 'event' ? [{ part, name: trigger.name }] : [],
    ),
  )
  const observations = columns.map(({ component }) => ({
    part,
    kind: 'read' as const,
    subject: 'Giraffe.' + component,
    clock: 'event',
  }))
  const target = bundle.target({ platform: 'node', strict: true, events, observations })
  return read(bundle.plan(read(bundle.game(part, source, {})), target, bundle.catalog()))
}

export function selectedAbilities(servings = servingsPerAdult) {
  const source = abilityGame(servings)
  const plan = abilitySelection(source)
  return read(game.linkGame(source, {}, read(bundle.defaults(plan, 'animal'))))
}

// A row encodes exactly these three columns. Check every expression, including
// rejection guards, before asking the runtime for any transition.
function stored(value: composition.Expression | composition.Condition) {
  if (typeof value === 'number') return
  switch (value.kind) {
    case 'ref':
      if (
        !value.path &&
        columns.some(
          (col) => value.component === col.component && (!value.entity || value.entity === col.entity),
        )
      )
        return
      break
    case 'equals':
    case 'above':
    case 'below':
    case 'add':
    case 'multiply':
      stored(value.left)
      stored(value.right)
      return
    case 'or':
    case 'and':
      value.conditions.forEach(stored)
      return
    case 'not':
      stored(value.condition)
      return
  }
  throw Error('Unsupported ability input: ' + value.kind)
}

function synchronous(step: composition.Effect) {
  switch (step.kind) {
    case 'sequence':
    case 'atomic':
      step.effects.forEach(synchronous)
      return
    case 'ensure':
      if (step.code !== 'ability.busy' || step.details) throw Error('Unsupported ability rejection')
      stored(step.condition)
      return
    case 'set':
    case 'increment':
      stored(step.target)
      stored(step.value)
      return
    default:
      throw Error('Unsupported ability effect: ' + step.kind)
  }
}

// Specialize this finite, synchronous declaration. Evaluate every reachable
// state/event pair with Everlight. Never infer guards from the animation code.
export function bakeAbilities(
  servings = servingsPerAdult,
  plan: GamePlan = selectedAbilities(servings),
) {
  const [entity] = plan.ir.entities
  if (
    plan.ir.entities.length !== 1 ||
    plan.ir.systems.length ||
    plan.ir.processors?.length ||
    entity.components.length !== columns.length ||
    columns.some((col, i) => {
      const component = entity.components[i]
      return (
        col.entity !== entity.id ||
        col.component !== component.id ||
        component.kind !== 'component' ||
        component.port
      )
    })
  )
    throw Error('Expected only the three giraffe state columns')
  const events = entity.rules.map(({ trigger, effects, ports }) => {
    if (trigger.kind !== 'event' || trigger.fields || trigger.target || ports)
      throw Error('Expected a plain external ability event')
    effects.forEach(synchronous)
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
  try {
    remember(columns.map((k) => initial.read(k)))
  } finally {
    initial.dispose()
  }
  const edges: Record<string, number[]> = Object.fromEntries(events.map((name) => [name, []]))
  for (const values of states) {
    const at = plan.withInitial(columns.map((target, i) => ({ target, value: values[i] })))
    for (const name of events) {
      const run = at.create()
      try {
        const r = run.trySend(name)
        const next = columns.map((k) => run.read(k))
        if (!r.ok) {
          if (
            r.error.code !== 'ability.busy' ||
            r.error.kind !== 'rejection' ||
            r.error.context.committed ||
            next.some((n, i) => n !== values[i])
          )
            throw Error('Unsupported ability rejection')
          edges[name].push(-1)
        } else {
          if (r.value.length) throw Error('Unexpected ability emission')
          edges[name].push(remember(next))
        }
      } finally {
        run.dispose()
      }
    }
  }
  return { edges, targets: states.map((s) => s[1] / servings), adults: states.map((s) => s[2]) }
}
