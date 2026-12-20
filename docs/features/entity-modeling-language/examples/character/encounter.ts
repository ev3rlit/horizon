import {
  above,
  component,
  compose,
  constraint,
  divide,
  emit,
  entity,
  event,
  field,
  game,
  matching,
  not,
  numberInput,
  payload,
  property,
  query,
  ref,
  rule,
  struct,
  system,
  targeted,
  values,
  when,
} from 'everlight-engine/composition'
import { ability, damage } from 'everlight-engine/gameplay'

export function resource(name: string) {
  const current = ref(name, ['current'])
  const maximum = ref(name, ['maximum'])
  return compose(
    property('current', { type: 'number', default: 100, min: 0 }),
    property('maximum', { type: 'number', default: 100, exclusiveMin: 0 }),
    property('ratio', { type: 'number', computed: divide(current, maximum) }),
    constraint(not(above(current, maximum))),
  )
}
export const Health = component(
  'Health',
  struct(resource('Health'), property('regeneration', { type: 'number', default: 0, min: 0 })),
)
export const Mass = component('Mass', { type: 'number', unit: 'kg', exclusiveMin: 0 })
const current = ref('Health', ['current'])
const hit = targeted(event('hit', field('amount', numberInput(Number.MIN_VALUE, Number.MAX_VALUE))))
export const Damage = system(
  'Damage',
  matching('Health'),
  rule('OnHit', when(hit, ability(damage(current, payload('amount')), emit('Damaged', current))), {
    reads: [current],
    writes: [current],
    emits: ['Damaged'],
  }),
)
export const Living = query('Living', matching('Health'), { where: above(current, 0) })

export const Character = entity('Character', Health)
const Bridge = entity('Bridge', Health)
const Rock = entity('Rock', Mass)
export const Elite = entity('Elite', Character, values(Health, { current: 150, maximum: 150 }))
export const Rowan = entity('Rowan', Elite, values(Health, { current: 120 }))
export const Mira = entity('Mira', Elite)
const Gate = entity('Gate', Bridge)
const Stone = entity('Stone', Rock, values(Mass, 10))
export const encounter = game(Rowan, Mira, Gate, Stone, Damage, Living)
