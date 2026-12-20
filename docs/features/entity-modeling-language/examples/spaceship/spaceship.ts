import { component, connect, entity, game, relation, relationType } from 'everlight-engine/composition'
import { Character, Damage, Health } from '../character/encounter.ts'

const Propulsion = component('Propulsion', { type: 'number', default: 10 })
const Ship = entity('Ship', Health, Propulsion)
const Crew = entity('Crew', Character, component('CrewMember', { type: 'tag' }))
const Piloting = relationType('Piloting', ['CrewMember'], ['Propulsion'], {
  inverse: 'crew',
  outgoing: { max: 1 },
  fields: { seat: { type: 'integer', min: 0, max: 3 } },
  unique: [['target', 'seat']],
  onSourceDelete: 'detach',
  onTargetDelete: 'detach',
})
export const board = (who: string, ship: string, seat: number) =>
  connect(who, relation(Piloting, ship, { seat }))
export const fleet = game(
  Damage,
  Piloting,
  entity('One', Ship),
  entity('Two', Ship),
  entity('Ana', Crew, relation(Piloting, 'One', { seat: 0 })),
  entity('Bea', Crew),
)
