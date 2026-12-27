import { z } from 'zod'
import type { InterfaceSnapshot, InterfaceDefinition } from './ports.js'

const key = z.string().min(1).max(256)
export const interfaceCallSchema = z.discriminatedUnion('op', [
  z.strictObject({ op: z.literal('list') }),
  z.strictObject({ op: z.literal('get'), id: key }),
  z.strictObject({ op: z.literal('request'), ref: key }),
  z.strictObject({ op: z.literal('events'), id: key, after: key.optional() }),
  z.strictObject({
    op: z.literal('run'),
    id: key,
    action: key,
    value: z.int(),
    inputId: key.regex(/^in-[a-z0-9]+$/),
    basis: key,
  }),
  z.strictObject({ op: z.literal('confirm'), ref: key }),
])
export type InterfaceCall = z.infer<typeof interfaceCallSchema>
export type InterfaceReply = { ok: true; value: unknown } | { ok: false; error: { code: string } }
export type PublicEvents = { events: readonly { key: string; kind: string }[]; next: string }
export type PublicReceipt = {
  ref: string
  id: string
  action: string
  value: number
  unit: string
  resultRevision: number
  accepted: true
  status: 'applied' | 'rejected' | 'unknown'
  delivery: 'delivered' | 'failed' | 'none' | 'unconfirmed'
  effectAt?: { commit: number; timeUs: number }
  reason?: string
  expired?: boolean
}
export type PublicAction = {
  value: { type: 'integer'; min: number; max: number; unit: string }
  effects: readonly string[]
  availability: 'ready' | 'insufficient' | 'unknown'
}
export type PublicGoalTest =
  | { ratio: readonly [string, string]; atLeast: number }
  | { field: string; atLeast: number; unit: string }
export type PublicView = {
  id: string
  source: Omit<InterfaceSnapshot, 'values' | 'actions' | 'goal' | 'version' | 'condition'>
  fields: Readonly<Record<string, { value: number; meaning: string; unit: string }>>
  actions: Readonly<Record<string, PublicAction>>
  goal?: { id: string; version: number; test: PublicGoalTest }
  condition: boolean | null
}
export type PublicTarget = {
  view: PublicView
  canSubmit: boolean
  requests: readonly string[]
  basis?: string
  eventCursor?: string
}
export type PublicDescription = {
  title: string
  definition: InterfaceDefinition
  test: PublicGoalTest
  arguments: Readonly<Record<string, { unit: string; resource?: string }>>
  reasons?: readonly string[]
}
