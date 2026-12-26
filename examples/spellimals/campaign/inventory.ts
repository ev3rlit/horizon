import { initialMember, validateEdits } from '../content/animals'
import { level, reported } from '../content/quests'
import { products } from '../content/shop'
import { springs } from '../content/springs'
import { wildlife } from '../content/wild'
import { requireRule } from './rules'
import type { Equipment, Member, MemberId, Seat, Travel } from './types'

export function playerName(raw: string) {
  requireRule(typeof raw === 'string' && !/\p{Cc}/u.test(raw), 'name.invalid')
  const name = raw.trim().normalize('NFC')
  requireRule(name && [...name].length <= 12, 'name.invalid')
  return name
}

export function companion(t: Travel, id: MemberId) {
  const m = t.members.find((m) => m.id === id)
  requireRule(m, 'member.missing')
  return m
}

export function checkEquipment(t: Travel, m: Member) {
  const original = initialMember(m.id)
  requireRule(
    m.gear === null || (['scarf', 'bell', 'knot'].includes(m.gear) && t.owned.includes(m.gear)),
    'gear.unowned',
  )
  requireRule(
    m.look === null || (['brooch', 'saddle', 'keeperBell'].includes(m.look) && t.owned.includes(m.look)),
    'gear.unowned',
  )
  requireRule(
    m.passive === original.passive ||
      ((['counter', 'recharge', 'cleanse', 'guardian', 'rewind'].includes(m.passive) ||
        springs.some((s) => s.passive === m.passive) ||
        wildlife.some((w) => w.passive === m.passive)) &&
        t.learned.includes(m.passive)),
    'edit.locked',
  )
  requireRule(m.pact === null || (m.pact === 'stride' && t.learned.includes('stride')), 'edit.locked')
  validateEdits(m, level(t), t.learned)
}

export function equip(t: Travel, change: Equipment) {
  const m = companion(t, change.member)
  // A loadout patch can move an accessory in one transaction. It never changes
  // the animal's permanent identity, innate skill or another slot's equipment.
  for (const key of Object.keys(change))
    requireRule(
      ['member', 'gear', 'look', 'passive', 'pact', 'edits'].includes(key),
      'edit.incompatible',
    )
  const { member: _, ...selection } = change
  Object.assign(m, structuredClone(selection))
  checkEquipment(t, m)
  for (const other of t.members) {
    if (other === m) continue
    if (m.gear && other.gear === m.gear) other.gear = null
    if (m.look && other.look === m.look) other.look = null
  }
}

export function buy(t: Travel, id: string) {
  const product = products.find((p) => p.id === id)
  requireRule(product && reported(t, product.unlock), 'shop.locked')
  requireRule(!t.owned.includes(id), 'shop.sold')
  requireRule(t.silver >= product.price, 'shop.funds')
  t.owned.push(id)
}

export function checkParty(t: Travel, seats: Seat[]): asserts seats is Travel['lineup'] {
  requireRule(Array.isArray(seats) && seats.length === 3, 'party.size')
  requireRule(
    seats.every((s) => t.members.some((m) => m.id === s.member)),
    'party.unknown',
  )
  requireRule(new Set(seats.map((s) => s.member)).size === 3, 'party.duplicate')
  requireRule(
    seats.every((s) => ['FL', 'FC', 'FR', 'BL', 'BC', 'BR'].includes(s.cell)) &&
      new Set(seats.map((s) => s.cell)).size === 3,
    'party.cell',
  )
}
export function arrange(t: Travel, seats: Seat[]) {
  checkParty(t, seats)
  t.lineup = structuredClone(seats)
  if (!seats.some((s) => s.member === t.leader)) t.leader = seats[0].member
}
