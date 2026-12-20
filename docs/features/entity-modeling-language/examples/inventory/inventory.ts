import {
  above,
  add,
  atRevision,
  batch,
  catalog,
  changes,
  component,
  connect,
  constraint,
  count,
  disconnect,
  emit,
  entity,
  event,
  field,
  game,
  increment,
  integerInput,
  message,
  multiply,
  not,
  payload,
  property,
  ref,
  relation,
  relationType,
  requireLink,
  sequence,
  struct,
  targeted,
  values,
  wait,
  when,
  seconds,
  type EntityPart,
  type Relation,
} from 'everlight-engine/composition'
import { array, map } from 'everlight-engine/collections'
import { byKey, openCatalogs, type Bundle } from 'everlight-engine/game-data'
import { Character } from '../character/encounter.ts'

// Static rows have no owner, mutable quantity or equipment state.
export const definitions: Bundle = {
  format: 'everlight.game-data/1',
  schemaVersion: 1,
  collections: {
    ItemDefinition: {
      key: ['id'],
      rows: [0, 1, 2, 3],
      indexes: [{ name: 'byHands', fields: ['hands'] }],
    },
  },
  rows: [
    { id: 'sword', slots: ['mainHand', 'offHand'], hands: 1 },
    { id: 'shield', slots: ['offHand'], hands: 1 },
    { id: 'axe', slots: ['mainHand'], hands: 2 },
    { id: 'ore', slots: [], hands: 0 },
  ],
  links: [],
}
export const definition = (key: string) => openCatalogs(definitions).one(byKey('ItemDefinition', key))
const Stock = component(
  'Stock',
  struct(
    property('definition', { type: 'asset', collection: 'ItemDefinition', version: 1, immutable: true }),
    property('quantity', { type: 'integer', min: 1, max: 999, default: 1 }),
    property('durability', { type: 'number', min: 0, max: 1, default: 1 }),
    property(
      'modifiers',
      array(
        struct(
          property('name', { type: 'string', minLength: 1 }),
          property('amount', { type: 'number' }),
        ),
        { default: [], maxLength: 8, uniqueBy: 'name' },
      ),
    ),
    property('labels', map({ type: 'string' }, { type: 'string' }, { default: [], maxLength: 4 })),
  ),
)
const transferNotice = when(
  targeted(event('transferred')),
  emit('Transferred', ref('Stock', ['quantity'])),
)
export const item = (id: string, key: string, quantity = 1) =>
  entity(id, Stock, values(Stock, { definition: key, quantity }), transferNotice)
export const Contains = relationType('Contains', ['Storage'], ['Stock'], {
  inverse: 'inventory',
  incoming: { max: 1 },
  owned: true,
  onSourceDelete: 'cascade',
  onTargetDelete: 'detach',
})
const used = count(Contains)
const capacity = ref('Storage', ['capacity'])
const Storage = component(
  'Storage',
  struct(
    property('capacity', { type: 'integer', min: 1 }),
    property('usedSlots', { type: 'integer', computed: used }),
    property('remaining', { type: 'integer', computed: add(capacity, multiply(-1, used)) }),
    constraint(not(above(used, capacity))),
  ),
)

const asset = ref('Stock', ['definition'])
export const Equipped = relationType('Equipped', ['Storage'], ['Stock'], {
  inverse: 'wearer',
  incoming: { max: 1 },
  unique: [['source', 'slot']],
  onSourceDelete: 'detach',
  onTargetDelete: 'detach',
  fields: { slot: { type: 'enum', choices: ['head', 'mainHand', 'offHand'] } },
  constraints: [
    { kind: 'requires', relation: 'Contains' },
    { kind: 'allows', key: 'slot', asset, property: 'slots' },
    { kind: 'excludes', asset, property: 'hands', equals: 2, where: { slot: 'offHand' } },
  ],
})
export const owns = (to: string) => relation(Contains, to)
export const wears = (to: string, slot: string): Relation => relation(Equipped, to, { slot })
export const pack = (id: string, size: number, ...parts: EntityPart[]) =>
  entity(id, Character, Storage, values(Storage, { capacity: size }), parts)
export const inventories = game(catalog(definitions), Contains, Equipped)
export const inventory = game(
  inventories,
  pack('A', 1, owns('S'), wears('S', 'mainHand')),
  pack('B', 1, owns('T')),
  pack('C', 1),
  item('S', 'sword'),
  item('T', 'ore', 9),
)
export function transfer(revision: number, sender: string, receiver: string, id: string) {
  return changes(
    atRevision(revision),
    requireLink(sender, 'Contains', id),
    disconnect(sender, 'Equipped', id, true),
    disconnect(sender, 'Contains', id),
    connect(receiver, owns(id)),
    batch(message('transferred', 1, id)),
  )
}

const Units = component('Units', { type: 'integer', min: 0, max: 10 })
const amount = field('amount', integerInput(1, 10))
const bin = (id: string, units: number) =>
  entity(
    id,
    Units,
    values(Units, units),
    when(
      targeted(event('debit', amount)),
      sequence(
        increment('Units', multiply(-1, payload(amount))),
        emit('Debited', payload(amount)),
        wait(seconds(1)),
        emit('Received', payload(amount)),
      ),
    ),
    when(targeted(event('credit', amount)), increment('Units', payload(amount))),
  )
export const stockroom = game(bin('A', 6), bin('B', 9))
export const moveUnits = (revision: number, from: string, to: string, amount: number) =>
  changes(
    atRevision(revision),
    batch(message('debit', { amount }, from), message('credit', { amount }, to)),
  )
