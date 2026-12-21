import { z } from 'zod'
import { withParts, type ResultPart } from '../composition/parts.js'
import { checkGameTree } from '../composition/game-tree.js'
import { checkTree, freeze } from '../declarations.js'
import {
  gameSchema,
  id,
  referenceSchema,
  eventValueSchema,
  signalKeySchema as key,
  type Ref,
} from '../composition/schema.js'
import type { GamePart, Part } from '../composition/dsl.js'
import { gameFragments } from '../composition/assembly.js'
import { errorCode, resultSchema } from '../result.js'
import {
  commandInputSchema,
  domainSchema,
  type Domain,
  type Body,
  type Command as DomainCommand,
} from '../domains/schema.js'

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

const permission = z.strictObject({
  kind: z.literal('grant'),
  peer: id,
  action: id,
  rejections: z.array(errorCode).max(128),
})
export type Grant = z.infer<typeof permission>
export const grant = (peer: string, action: string, ...rejections: Part<string>[]): Grant => ({
  kind: 'grant',
  peer,
  action,
  rejections: rejections.flat(),
})
export const networkSchema = z.strictObject({
  kind: z.literal('network'),
  version: z.literal(1),
  game: gameSchema,
  fields: z.array(field).min(1).max(8192),
  contracts: z.array(replicationContractSchema).min(1).max(1024).optional(),
  bodies: domainSchema.shape.bodies.min(1).optional(),
  commands: domainSchema.shape.commands.min(1).optional(),
  grants: z.array(permission).min(1).max(8192).optional(),
})
export type Network = z.infer<typeof networkSchema>
export type Field = z.infer<typeof field>
export type Policy = z.infer<typeof policy>
export type Authority = z.infer<typeof authority>
export type NetworkPart =
  Network | GamePart | Field | ReplicationContract | Domain | DomainCommand | Body | Grant
export const networkResult = (...parts: ResultPart<NetworkPart>[]) =>
  withParts(parts, (items) => network(items), 'game')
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
  const games = gameFragments(),
    contracts: ReplicationContract[] = [],
    bodies: Body[] = [],
    commands: DomainCommand[] = [],
    grants: Grant[] = [],
    fields: Field[] = []
  for (const [index, p] of parts.flat().entries()) {
    if (!('kind' in p)) games.add(index, p)
    else if (p.kind === 'network' || p.kind === 'domain') {
      checkGameTree(p)
      // The headless host evaluates gameplay and contact queries. Routes and
      // graphics bindings belong to the presentation consuming these rules.
      const data = p.kind === 'network' ? networkSchema.parse(p) : domainSchema.parse(p)
      games.add(index, data.game)
      if (data.commands) commands.push(...data.commands)
      if (data.bodies) bodies.push(...data.bodies)
      if (data.kind === 'network') {
        fields.push(...data.fields)
        if (data.contracts) contracts.push(...data.contracts)
        if (data.grants) grants.push(...data.grants)
      }
    } else if (p.kind === 'replicate') fields.push(p)
    else if (p.kind === 'replicationContract') contracts.push(p)
    else if (p.kind === 'grant') grants.push(p)
    else if (p.kind === 'sphere') bodies.push(p)
    else if (p.kind === 'command' || p.kind === 'sweep') commands.push(p)
    else games.add(index, p)
  }
  const doc = {
    kind: 'network',
    version: 1,
    game: games.build(),
    fields,
    ...(contracts.length && { contracts }),
    ...(bodies.length && { bodies }),
    ...(commands.length && { commands }),
    ...(grants.length && { grants }),
  }
  checkGameTree(doc)
  return networkSchema.parse(doc)
}

const counter = z.int().nonnegative()
const header = { version: z.literal(1), session: id, epoch: counter.positive() }
const destination = { ...header, peer: id }
const stamp = { ...destination, cursor: counter.positive(), tick: counter, processed: counter }
const sample = z.strictObject({ field: key, value: z.number(), tick: counter })
const declared = sample.extend({ writable: z.boolean(), linear: z.boolean() })
const action = z.strictObject({ id, input: commandInputSchema.optional() })
export type GrantedAction = z.infer<typeof action>
export const snapshotPacket = z.strictObject({
  ...stamp,
  kind: z.literal('snapshot'),
  fields: z.array(declared).max(8192),
  actions: z.array(action).min(1).max(1024).optional(),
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
export const actionSchema = z.strictObject({
  ...header,
  kind: z.literal('act'),
  sequence: counter.positive(),
  id,
  value: eventValueSchema.optional(),
})
export const writeSchema = z.discriminatedUnion('kind', [commandSchema, actionSchema])
export const receiptSchema = z.strictObject({
  ...destination,
  kind: z.literal('receipt'),
  sequence: counter.positive(),
  tick: counter,
  result: resultSchema(z.literal(true)),
})
export const messageSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('join'), version: z.literal(1) }),
  z.strictObject({ ...header, kind: z.literal('poll'), after: counter.optional() }),
  z.strictObject({ ...header, kind: z.literal('confirm'), request: writeSchema }),
  z.strictObject({ ...header, kind: z.literal('leave') }),
  commandSchema,
  actionSchema,
])
export const replySchema = z.discriminatedUnion('kind', [
  snapshotPacket,
  deltaPacket,
  receiptSchema,
  z.strictObject({ ...destination, kind: z.literal('confirmation'), receipt: receiptSchema }),
  z.strictObject({ ...destination, kind: z.literal('left') }),
])
export const protocolSchema = z.union([messageSchema, resultSchema(replySchema)])
export type Command = z.infer<typeof commandSchema>
export type ActionRequest = z.infer<typeof actionSchema>
export type WriteRequest = Command | ActionRequest
export type Sample = z.infer<typeof sample>
export type Declared = z.infer<typeof declared>
export type Packet = z.infer<typeof packetSchema>
export type Receipt = z.infer<typeof receiptSchema>
export type Message = z.infer<typeof messageSchema>
export type Reply = z.infer<typeof replySchema>
