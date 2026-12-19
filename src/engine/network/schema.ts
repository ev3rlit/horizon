import { z } from 'zod'
import { checkTree, freeze } from '../declarations.js'
import { gameSchema, id, referenceSchema, type Ref } from '../composition/schema.js'
import { game, type GamePart, type Part } from '../composition/dsl.js'
import { resultSchema } from '../result.js'

const authority = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('server') }),
  z.strictObject({ kind: z.literal('client'), peer: id, event: id }),
])
const policy = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('visible'), peers: z.array(id).min(1).max(1024) }),
  z.strictObject({ kind: z.literal('rate'), hz: z.number().min(0.001).max(1000) }),
  z.strictObject({ kind: z.literal('quantize'), step: z.number().min(1e-9).max(1e9) }),
  z.strictObject({ kind: z.literal('linear') }),
])
const field = z.strictObject({
  kind: z.literal('replicate'),
  signal: referenceSchema,
  authority,
  policies: z.array(policy).max(4),
})
const local = z.strictObject({ kind: z.literal('localOnly'), signal: referenceSchema })
export const replicationContractSchema = z.strictObject({
  kind: z.literal('replicationContract'),
  id: z.string().regex(/^[a-zA-Z][a-zA-Z0-9_.-]{0,127}$/),
  version: z.int().positive(),
  fields: z
    .array(z.discriminatedUnion('kind', [field, local]))
    .min(1)
    .max(8192),
})
export type ReplicationContract = z.infer<typeof replicationContractSchema>
export type ReplicationRequirement = ReplicationContract['fields'][number]
export const localOnly = (signal: Ref): z.infer<typeof local> => ({ kind: 'localOnly', signal })
export function replicationContract(
  id: string,
  version: number,
  ...requirements: Part<ReplicationRequirement>[]
): ReplicationContract {
  const doc = { kind: 'replicationContract', id, version, fields: requirements.flat() }
  checkTree(doc)
  return freeze(replicationContractSchema.parse(doc))
}
/** Explicitly opt into the fields a feature asks to publish. Passing just
 * the contract to network() never changes who receives a state value. */
export const replicatedFields = (contract: ReplicationContract): readonly Field[] =>
  Object.freeze(contract.fields.filter((field) => field.kind === 'replicate'))

export const networkSchema = z.strictObject({
  kind: z.literal('network'),
  version: z.literal(1),
  game: gameSchema,
  fields: z.array(field).min(1).max(8192),
  contracts: z.array(replicationContractSchema).min(1).max(1024).optional(),
})
export type Network = z.infer<typeof networkSchema>
export type Field = z.infer<typeof field>
export type Policy = z.infer<typeof policy>
export type Authority = z.infer<typeof authority>
export type NetworkPart = Network | GamePart | Field | ReplicationContract
export const serverOnly = (): Authority => ({ kind: 'server' })
export const clientInput = (peer: string, event: string): Authority => ({ kind: 'client', peer, event })
export const visibleTo = (...peers: string[]): Policy => ({ kind: 'visible', peers })
export const linear = (): Policy => ({ kind: 'linear' })
export const hz = (hz: number): Policy => ({ kind: 'rate', hz })
export const quantize = (step: number): Policy => ({ kind: 'quantize', step })
export const replicate = (signal: Ref, authority: Authority, ...policies: Part<Policy>[]): Field => ({
  kind: 'replicate',
  signal,
  authority,
  policies: policies.flat(),
})
export function network(...parts: Part<NetworkPart>[]): Network {
  const games: GamePart[] = [],
    contracts: ReplicationContract[] = [],
    fields: Field[] = []
  for (const p of parts.flat()) {
    if ('kind' in p && p.kind === 'network') {
      checkTree(p)
      const data = networkSchema.parse(p)
      games.push(data.game)
      fields.push(...data.fields)
      if (data.contracts) contracts.push(...data.contracts)
    } else if ('kind' in p && p.kind === 'replicate') fields.push(p)
    else if ('kind' in p && p.kind === 'replicationContract') contracts.push(p)
    else games.push(p)
  }
  const doc = {
    kind: 'network',
    version: 1,
    game: game(games),
    fields,
    ...(contracts.length && { contracts }),
  }
  checkTree(doc)
  return networkSchema.parse(doc)
}

const key = z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,63}\.[A-Za-z][A-Za-z0-9_-]{0,63}$/)
const counter = z.int().nonnegative()
const header = { version: z.literal(1), session: id, epoch: counter.positive() }
const destination = { ...header, peer: id }
const stamp = { ...destination, cursor: counter.positive(), tick: counter, processed: counter }
const sample = z.strictObject({ field: key, value: z.number(), tick: counter })
const declared = sample.extend({ writable: z.boolean(), linear: z.boolean() })
export const snapshotPacket = z.strictObject({
  ...stamp,
  kind: z.literal('snapshot'),
  fields: z.array(declared).max(8192),
})
export const deltaPacket = z.strictObject({
  ...stamp,
  kind: z.literal('delta'),
  base: counter.positive(),
  fields: z.array(sample).max(8192),
})
export const packetSchema = z.discriminatedUnion('kind', [snapshotPacket, deltaPacket])
export const commandSchema = z.strictObject({
  ...header,
  kind: z.literal('command'),
  sequence: counter.positive(),
  field: key,
  value: z.number(),
})
const receipt = z.strictObject({
  ...destination,
  kind: z.literal('receipt'),
  sequence: counter.positive(),
  tick: counter,
  result: resultSchema(z.literal(true)),
})
export const messageSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('join'), version: z.literal(1) }),
  z.strictObject({ ...header, kind: z.literal('poll'), after: counter.optional() }),
  z.strictObject({ ...header, kind: z.literal('leave') }),
  commandSchema,
])
export const replySchema = z.discriminatedUnion('kind', [
  snapshotPacket,
  deltaPacket,
  receipt,
  z.strictObject({ ...destination, kind: z.literal('left') }),
])
export const protocolSchema = z.union([messageSchema, resultSchema(replySchema)])
export type Command = z.infer<typeof commandSchema>
export type Sample = z.infer<typeof sample>
export type Declared = z.infer<typeof declared>
export type Packet = z.infer<typeof packetSchema>
export type Receipt = z.infer<typeof receipt>
export type Message = z.infer<typeof messageSchema>
export type Reply = z.infer<typeof replySchema>
