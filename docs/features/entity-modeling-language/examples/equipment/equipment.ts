import { changes, connect, disconnect, game } from 'everlight-engine/composition'
import { inventories, item, owns, pack, wears } from '../inventory/inventory.ts'

export const equipment = game(
  inventories,
  pack('A', 3, owns('S'), owns('Shield'), owns('Axe'), wears('Shield', 'offHand')),
  pack('B', 1, owns('Other')),
  item('S', 'sword'),
  item('Shield', 'shield'),
  item('Axe', 'axe'),
  item('Other', 'sword'),
)
export const equip = (owner: string, item: string, slot: string) => connect(owner, wears(item, slot))
export const exchange = changes(disconnect('A', 'Equipped', 'Shield'), equip('A', 'Axe', 'mainHand'))
