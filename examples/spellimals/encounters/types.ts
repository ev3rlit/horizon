import type { Report } from '../battle'
import type { Side } from '../cards'
import type { Encounter, Member, MemberId, QuestId, Seat } from '../campaign/types'
import type { Position } from '../flight'
import type { Attributes } from '../gas'
import type { Spell, Element } from '../spell'

export type UnitKey = string
export type Order = { frame: number; tactic: 'strike' | 'guard' }
export type Unit = Pick<
  Member,
  'name' | 'species' | 'coat' | 'skill' | 'passive' | 'gear' | 'look' | 'pact'
> & {
  key: UnitKey
  member: MemberId | null
  side: Side
  local: number
  stats: Attributes
  spell: Spell
  x: number
  z: number
  lane: number
  behavior: 'auto' | 'script' | 'target'
}
export type Shape =
  | { kind: 'line'; from: Position; to: Position; width: number }
  | { kind: 'ring'; center: Position; radius: number }
  | { kind: 'point'; center: Position }
export type Action = {
  id: string
  actor: UnitKey
  at: number
  wind: number
  kind: 'line' | 'ring' | 'rush' | 'curse' | 'poke'
  target: 'nearest' | 'longest'
  shape: { length: number; width: number } | { radius: number } | null
  effect: {
    damage: number
    echo?: { after: number; wind: number; damage: number }
    escorts?: { key: UnitKey; x: number; z: number }[]
    shadow?: UnitKey
    duration?: number
  }
}
export type Hazard = {
  castId: string
  kind: 'line' | 'ring' | 'echo' | 'dash' | 'poke' | 'curse'
  at: number
  release: number
  shape: Shape
}
export type Sortie = {
  v: 1
  rules: number
  content: number
  trip: string
  attempt: string
  purpose: 'story' | 'rematch' | 'practice' | 'wild'
  quest: QuestId | null
  encounter: Encounter
  seed: number
  limit: number
  lineup: Seat[]
  units: Unit[]
  goal: { kind: 'calm'; targets: UnitKey[] } | { kind: 'practice' }
  actions: Action[]
  layout?: 'line' | 'pair' | 'charge' | 'miss'
}
export type End = 'won' | 'timeout' | 'wipe' | 'mutual' | 'retreat' | 'practice'
export type Hit = { unit: UnitKey; x: number; z: number; absorbed: number; damage: number }
export type UnitResult = Report['units'][number] & { key: UnitKey; x: number; z: number }
export type BattleMoment = {
  frame: number
  seq: number
  kind: 'order' | 'start' | 'interrupt' | 'release' | 'hit' | 'fall' | 'goal' | 'cast' | 'step'
  actor: UnitKey
  castId: string
  shape: Shape | null
  targets: UnitKey[]
  hits: Hit[]
  by?: UnitKey
  tactic?: Order['tactic']
  node?: number
  element?: Element
}
export type BattleRecord = {
  input: Sortie
  end: End
  frame: number
  units: UnitResult[]
  moments: BattleMoment[]
  orders?: Order[]
  denied: number
}
