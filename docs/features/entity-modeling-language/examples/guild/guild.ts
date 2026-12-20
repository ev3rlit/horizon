import {
  above,
  and,
  component,
  count,
  entity,
  game,
  ref,
  refine,
  relation,
  relationType,
  updateLink,
  values,
} from 'everlight-engine/composition'
import { Living } from '../character/encounter.ts'
import { inventories, item, owns, pack, wears } from '../inventory/inventory.ts'

const Guild = component('Guild', { type: 'tag' })
const Skill = component('Skill', { type: 'tag' })
const Quest = component('Quest', { type: 'tag' })
const Membership = relationType('Membership', ['Health'], ['Guild'], {
  outgoing: { max: 1 },
  inverse: 'members',
  onTargetDelete: 'detach',
  onSourceDelete: 'detach',
  fields: { rank: { type: 'enum', choices: ['member', 'officer', 'leader'], default: 'member' } },
})
const Learned = relationType('Learned', ['Health'], ['Skill'], {
  inverse: 'students',
  onTargetDelete: 'restrict',
  onSourceDelete: 'detach',
  fields: { proficiency: { type: 'number', min: 0, max: 1, default: 0 } },
})
const Progress = relationType('Progress', ['Health'], ['Quest'], {
  inverse: 'participants',
  onTargetDelete: 'restrict',
  onSourceDelete: 'detach',
  fields: { stage: { type: 'integer', min: 0, default: 0 } },
})
const metres = { type: 'number', unit: 'm', space: 'world', default: 0 } as const
const Position = component('Position', { type: 'struct', fields: { x: metres, y: metres, z: metres } })
const Nearby = refine(Living, 'Nearby', ['Position'], {
  where: and(above(count(Membership), 0), above(count('Equipped', { where: { slot: 'mainHand' } }), 0)),
  within: {
    coordinates: ['x', 'y', 'z'].map((key) => ref('Position', [key])),
    center: [0, 0, 0],
    radius: 5,
    unit: 'm',
    space: 'world',
  },
  orderBy: [{ value: ref('Health', ['current']), direction: 'desc' }],
  include: ['Contains', 'Equipped'],
  limit: 10,
})
const member = (name: string, weapon: string, x: number) =>
  pack(
    name,
    2,
    Position,
    values(Position, { x, y: 4 }),
    relation(Membership, 'Sun'),
    relation(Learned, 'Archery'),
    relation(Progress, 'Trail'),
    owns(weapon),
    wears(weapon, 'mainHand'),
  )
export const guild = game(
  inventories,
  Membership,
  Learned,
  Progress,
  Nearby,
  member('Rowan', 'Blade', 3),
  member('Mira', 'Sabre', 4),
  item('Blade', 'sword'),
  item('Sabre', 'sword'),
  entity('Sun', Guild),
  entity('Moon', Guild),
  entity('Archery', Skill),
  entity('Trail', Quest),
)
export const train = updateLink('Rowan', 'Learned', 'Archery', { proficiency: 0.7 })
export const advance = updateLink('Rowan', 'Progress', 'Trail', { stage: 2 })
