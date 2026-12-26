import { z } from 'zod'
import { tile } from '../field/world'
import type { Skill, Passive } from '../grimoire'
import type { HabitatId } from '../habitats'
import type { Sortie, BattleRecord, Order } from '../encounters/types'
export type { Sortie, BattleRecord, Order }
export type Encounter = 'mill' | 'R1' | 'R2' | 'R3' | 'R4' | 'R5' | 'practice'
export type Slot = 'A' | 'B' | 'C'

export const token = z.string().regex(/^[^/\p{Cc}\s]+$/u)
const nonnegative = z.int().nonnegative()
const text = z.string()
const strings = text.array()
const memberId = z.literal([0, 1, 2, 3, 4, 5, 6])
const region = z.enum(['farm', 'grassland', 'riverside', 'woodland', 'desert', 'snowfield'])
const place = z.strictObject({
  region,
  x: z.number().min(-tile.x).max(tile.x),
  z: z.number().min(-tile.z).max(tile.z),
  facing: z.number(),
})
const seat = z.strictObject({ member: memberId, cell: z.enum(['FL', 'FC', 'FR', 'BL', 'BC', 'BR']) })
const edit = z.strictObject({
  id: token,
  tech: z.enum(['split', 'pierce', 'echo', 'nova']),
  parent: token,
})
const member = z.strictObject({
  id: memberId,
  species: z.enum(['llama', 'rabbit', 'deer', 'hippo', 'camel', 'sheep', 'cat']),
  coat: nonnegative,
  name: text,
  skill: z.custom<Skill>((v) => typeof v === 'string'),
  passive: z.custom<Passive>((v) => typeof v === 'string'),
  pact: z.literal('stride').nullable(),
  edits: edit.array().max(3),
  gear: z.enum(['scarf', 'bell', 'knot']).nullable(),
  look: text.nullable(),
})
const questId = z.enum(['Q01', 'Q02', 'Q03', 'Q04', 'Q05', 'Q06', 'Q07', 'Q08', 'Q09', 'Q10', 'Q11'])
const story = z.strictObject({
  id: memberId,
  step: z.enum(['offered', 'started', 'done']),
  stage: nonnegative,
})
const puzzle = z.strictObject({ id: questId, values: strings })
const paused = z.strictObject({
  quest: questId,
  step: z.enum(['investigate', 'ready', 'after', 'report']),
  clues: strings,
  puzzle: puzzle.nullable(),
})
const orders = z
  .strictObject({ frame: z.int().positive(), tactic: z.enum(['strike', 'guard']) })
  .array()
  .optional()
const receipt = z.strictObject({ key: text, request: token })
// The travel envelope can still be opened if combat's rule version changes.
// The encounter reader validates the full input before ticking or replaying.
const row = z.record(text, z.json())
const sortie = z.strictObject({
  v: nonnegative,
  rules: nonnegative,
  content: nonnegative,
  trip: token,
  attempt: text,
  purpose: z.enum(['story', 'rematch']),
  quest: questId.nullable(),
  encounter: z.enum(['mill', 'R1', 'R2', 'R3', 'R4', 'R5']),
  seed: z.uint32(),
  limit: z.int().positive(),
  lineup: seat.array().length(3),
  units: row.array(),
  actions: row.array(),
  goal: row,
}) as unknown as z.ZodType<Sortie>
const record = z.strictObject({
  input: sortie,
  end: z.enum(['won', 'timeout', 'wipe', 'mutual', 'retreat']),
  frame: nonnegative,
  units: row.array(),
  moments: row.array(),
  denied: nonnegative,
  orders,
}) as unknown as z.ZodType<BattleRecord>
const active = z.strictObject({ input: sortie, frame: nonnegative, entrance: place, orders })
export const travelSchema = z.strictObject({
  trip: token,
  keeper: text,
  seed: z.uint32(),
  lastRequest: token,
  savedAt: nonnegative,
  position: place,
  signs: region.array(),
  seen: strings,
  tracked: text.nullable(),
  quest: questId.nullable(),
  step: z.enum(['idle', 'investigate', 'ready', 'after', 'report']),
  clues: strings,
  puzzle: puzzle.nullable(),
  paused: paused.array().max(11).optional(),
  receipts: receipt.array(),
  stories: story.array(),
  xp: nonnegative.max(1100),
  silver: nonnegative.max(250),
  learned: strings,
  owned: strings,
  members: member.array().min(3).max(7),
  lineup: z.tuple([seat, seat, seat]),
  leader: memberId,
  active: active.nullable(),
  history: record.array().max(12),
  ending: z.enum(['none', 'parade', 'home']),
})
export type MemberId = z.infer<typeof memberId>
export type Seat = z.infer<typeof seat>
export type Cell = Seat['cell']
export type Place = z.infer<typeof place>
export type EditChoice = z.infer<typeof edit>
export type Member = z.infer<typeof member>
export type QuestId = z.infer<typeof questId>
export type StoryState = z.infer<typeof story>
export type Puzzle = z.infer<typeof puzzle>
export type Active = z.infer<typeof active>
export type Receipt = z.infer<typeof receipt>
export type Travel = z.infer<typeof travelSchema>

export type Profile = { trip: string; request: string; keeper?: string; seed?: number }
export type Change = { revision: number; request: string; events: string[]; recovered: boolean }
export type Equipment = { member: MemberId } & Partial<
  Pick<Member, 'gear' | 'look' | 'passive' | 'pact' | 'edits'>
>
type Payloads = {
  accept: QuestId
  focus: QuestId | null
  report: QuestId
  inspect: string
  discover: string
  tame: BattleRecord
  solve: { spot: string; choice?: string }
  travel: HabitatId
  save: null
  track: string | null
  rename: { member: MemberId; name: string }
  buy: string
  equip: Equipment
  arrange: Seat[]
  leader: MemberId
  story: { member: MemberId; spot: string; choice?: string }
  endParade: null
  depart: Sortie
  checkpoint: { attempt: string; frame: number; orders?: Order[] }
  finish: BattleRecord
  retreat: BattleRecord
  cancel: string
}
export type Action = { [K in keyof Payloads]: { kind: K; payload: Payloads[K] } }[keyof Payloads]
export type Command = { trip: string; request: string; position?: Place } & Action
