import { z } from 'zod'
import { id } from '../composition/schema.js'
import { outputSchema } from '../composition/events.js'
import { snapshotSchema } from '../composition/snapshot.js'
import { ticks } from '../composition/plan.js'
import type { GamePlan } from '../composition/simulation.js'
import { checkSnapshotTree, checkGameTree } from '../composition/game-tree.js'
import { checkTree, freeze, sameData } from '../declarations.js'
import { EngineFault, issue, type SourcePath } from '../result.js'
import { networkSchema, receiptSchema, writeSchema, type Network } from './schema.js'
import { windowSize, type Peer } from './server.js'
import { publicOutcome, type Actions } from './actions.js'
import type { Column } from './index.js'

export type RoomPlan = {
  ir: Network
  game: GamePlan
  fields: ReadonlyMap<string, Column>
  actions: Actions
}
export const maxOutputs = 4096
export const slotSchema = id.max(52)
const revision = z.int().positive()
const delivery = z.strictObject({ command: writeSchema, receipt: receiptSchema })
const peerHistory = z.strictObject({
  peer: id,
  processed: revision,
  deliveries: z.array(delivery).min(1).max(windowSize),
})
const output = z.strictObject({
  revision,
  index: z.int().nonnegative(),
  output: outputSchema,
})
const policy = networkSchema.omit({ game: true })
export const roomSchema = z.strictObject({
  kind: z.literal('everlight.room'),
  version: z.literal(1),
  slot: slotSchema,
  revision,
  policy,
  snapshot: snapshotSchema,
  history: z.array(peerHistory).max(1024),
  outbox: z.array(output).max(maxOutputs),
})
export type RoomState = z.infer<typeof roomSchema>
export type QueuedOutput = z.infer<typeof output>
export function roomPolicy({ game: _, ...policy }: Network) {
  return policy
}
export function history(peers: ReadonlyMap<string, Peer>) {
  return [...peers]
    .filter(([, p]) => p.processed > 0)
    .map(([peer, p]) => ({
      peer,
      processed: p.processed,
      deliveries: [...p.history.values()],
    }))
}
export const roomSession = (slot: string, revision: number) => slot + '-' + revision.toString(36)
function invalid(path: SourcePath): never {
  throw new EngineFault(issue('network.invalidRoom', { phase: 'validation', path }))
}
function checkHistory(plan: RoomPlan, state: RoomState) {
  const peers = new Map<string, Peer>()
  for (const [index, { peer, processed, deliveries }] of state.history.entries()) {
    const path = ['history', index]
    if (peers.has(peer)) invalid([...path, 'peer'])
    if (deliveries.length !== Math.min(windowSize, processed)) invalid([...path, 'deliveries'])
    const items: Peer['history'] = new Map()
    let lastTick = 0,
      previous = 0,
      epoch = 0
    for (const [i, { command, receipt }] of deliveries.entries()) {
      const at = [...path, 'deliveries', i]
      const sequence = processed - deliveries.length + i + 1
      const generation = parseInt(command.session.slice(state.slot.length + 1), 36)
      if (
        !Number.isSafeInteger(generation) ||
        generation < 1 ||
        generation > state.revision ||
        generation < previous ||
        command.session !== roomSession(state.slot, generation)
      )
        invalid([...at, 'command', 'session'])
      if (generation === previous && command.epoch < epoch) invalid([...at, 'command', 'epoch'])
      if (command.sequence !== sequence) invalid([...at, 'command', 'sequence'])
      if (receipt.sequence !== sequence) invalid([...at, 'receipt', 'sequence'])
      if (receipt.peer !== peer) invalid([...at, 'receipt', 'peer'])
      if (receipt.session !== command.session) invalid([...at, 'receipt', 'session'])
      if (receipt.epoch !== command.epoch) invalid([...at, 'receipt', 'epoch'])
      if (receipt.tick < lastTick || receipt.tick > state.snapshot.tick)
        invalid([...at, 'receipt', 'tick'])
      let codes: ReadonlySet<string> | undefined
      if (command.kind === 'act') {
        try {
          codes = plan.actions.authorize(peer, command)
        } catch {
          invalid([...at, 'command'])
        }
      } else {
        const owner = plan.fields.get(command.field)?.field.authority
        if (owner?.kind !== 'client' || owner.peer !== peer) invalid([...at, 'command', 'field'])
      }
      // A restored receipt is exposed on confirm(), so enforce the same
      // disclosure rules as a newly executed command.
      if (JSON.stringify(publicOutcome(receipt.result, codes)) !== JSON.stringify(receipt.result))
        invalid([...at, 'receipt', 'result'])
      items.set(sequence, { command, receipt })
      lastTick = receipt.tick
      previous = generation
      epoch = command.epoch
    }
    peers.set(peer, {
      active: false,
      epoch: 0,
      processed,
      history: items,
      last: new Map(),
      cursor: 0,
      ack: 0,
    })
  }
  return peers
}
function checkOutputs(plan: RoomPlan, state: RoomState) {
  const rules = new Map(plan.game.graph.rules.map((rule) => [rule.id, rule]))
  let previous = 0,
    offset = 0,
    lastTime = 0
  for (const [i, { revision, index, output }] of state.outbox.entries()) {
    const path = ['outbox', i]
    if (revision > state.revision || revision < previous) invalid([...path, 'revision'])
    if (previous !== revision) offset = 0
    if (index !== offset++) invalid([...path, 'index'])
    const rule = rules.get(output.rule)
    if (!rule) invalid([...path, 'output', 'rule'])
    if (rule.entity !== output.entity) invalid([...path, 'output', 'entity'])
    if (!rule.emits.includes(output.name)) invalid([...path, 'output', 'name'])
    if (
      output.time < lastTime ||
      output.time > state.snapshot.tick / 1e6 ||
      ticks(output.time) / 1e6 !== output.time
    )
      invalid([...path, 'output', 'time'])
    previous = revision
    lastTime = output.time
  }
}
export function roomData(raw: unknown) {
  checkSnapshotTree(raw, 'room')
  const state = roomSchema.parse(raw)
  checkGameTree(state.snapshot.game)
  checkTree(state.policy)
  return freeze(state)
}
export function decodeRoom(plan: RoomPlan, slot: string, revision: number, text: string) {
  const state = roomData(JSON.parse(text))
  if (state.slot !== slot) invalid(['slot'])
  if (state.revision !== revision) invalid(['revision'])
  if (!sameData(state.policy, roomPolicy(plan.ir))) invalid(['policy'])
  return { state, peers: validateHistory(plan, state) }
}
export function validateHistory(plan: RoomPlan, state: RoomState) {
  const peers = checkHistory(plan, state)
  checkOutputs(plan, state)
  return peers
}
