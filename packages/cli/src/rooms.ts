import { z } from 'zod'
import {
  compileClock,
  inspectRoom,
  projectRoom,
  replaySchema,
  roomSchema,
  snapshotPacket,
} from './core.js'
import { passThrough, readFile, runFile } from './contracts.js'
import { inputPath, readOperand, readSource, source } from './input.js'
import { elapsed, entityId, play } from './program.js'
import { identifier, inputFile, reject, unwrap, type Environment } from './protocol.js'
import { operation, type Resource } from './registry.js'
import { confirmDelivery, runDelivery } from './room-delivery.js'
import { readNetwork } from './replication.js'
import {
  change,
  changeRoom,
  control,
  createRoom,
  dryRun,
  inspection,
  listRooms,
  loadRoom,
  roomSummary,
} from './room-storage.js'

const { slot, outbox, revision } = roomSchema.shape
const time = { at: play.at, clock: inputFile('Clock declaration (- for stdin)').optional() }
async function through(env: Environment, { at, clock }: { at?: string; clock?: string }) {
  if (!at && clock) reject('input.required', ['arguments', 'at'], '시계를 사용할 시각을 지정하세요.')
  const basis = clock ? (await readOperand(env, clock, 'clock')).interpret(compileClock) : undefined
  return at === undefined ? undefined : elapsed(at, basis)
}
const named = { identifier: slot, identifiers: listRooms }
const rooms: Resource = {
  ...named,
  kind: 'room',
  aliases: ['rooms'],
  summary: 'Private local network rooms with durable receipts and pending outputs',
  schemas: { room: roomSchema },
  operations: [
    operation({
      ...readFile,
      verb: 'get',
      summary: 'List local network room names',
      args: z.strictObject({}),
      result: z.strictObject({ rooms: z.array(slot) }),
      async run(call) {
        return { rooms: await listRooms(call) }
      },
    }),
    operation({
      ...runFile,
      verb: 'validate',
      summary: 'Validate a complete host archive and its receipt and output history',
      args: z.strictObject({ ...source, passThrough }),
      result: z.union([roomSchema, z.strictObject({ valid: z.literal(true), room: roomSummary })]),
      async run({ env }, args) {
        return (await readSource(env, args)).interpret((raw) => {
          const { room } = unwrap(inspectRoom(raw))
          return args.passThrough ? raw : { valid: true, room }
        })
      },
    }),
    operation({
      ...runFile,
      verb: 'inspect',
      id: 'optional',
      summary: 'Inspect a local room or detached archive, optionally as a single peer',
      args: z.strictObject({
        ...source,
        ...time,
        passThrough,
        peer: entityId.describe('Return only the packet visible to this peer').optional(),
      }),
      result: z.union([snapshotPacket, inspection.extend({ revision: identifier.optional() })]),
      async run({ command, env }, args) {
        const { id } = command.resource
        if (id && (args.file || args.stdin || args.inputFormat))
          reject(
            'input.conflict',
            ['arguments', 'file'],
            '저장된 방과 별도 문서를 함께 지정할 수 없습니다.',
          )
        if (!id) inputPath(args)
        const at = await through(env, args)
        const saved = id ? await loadRoom(env, id) : undefined
        const input = saved?.source ?? (await readSource(env, args))
        return input.interpret((raw) => {
          if (args.peer) return unwrap(projectRoom(raw, args.peer, at))
          const info = saved && at === undefined ? saved.info : unwrap(inspectRoom(raw, at))
          return saved ? { ...info, revision: saved.revision } : info
        })
      },
    }),
    operation({
      ...control,
      verb: 'create',
      summary: 'Start a new private room from a network declaration',
      args: z.strictObject({
        ...source,
        seed: play.seed,
        replay: inputFile('Replay input file (- for stdin)').optional(),
        dryRun,
      }),
      result: change,
      async run(call, args) {
        const plan = await readNetwork(call.env, args)
        const inputs = args.replay
          ? (await readOperand(call.env, args.replay, 'replay')).interpret(replaySchema.parse)
          : []
        return createRoom(call, plan, { seed: args.seed ?? 0, inputs }, args.dryRun)
      },
    }),
    operation({
      ...control,
      verb: 'step',
      revision: true,
      summary: 'Advance a pinned room and queue its new outputs',
      args: z.strictObject({ at: play.at.unwrap(), clock: time.clock, dryRun }),
      result: change,
      async run(call, args) {
        const at = await through(call.env, args)
        return changeRoom(call, args.dryRun, change, async (room) => {
          unwrap(await room.advanceTo(at!))
          return {}
        })
      },
    }),
    runDelivery,
    confirmDelivery,
  ],
}
const queue: Resource = {
  ...named,
  kind: 'outbox',
  summary: 'Host-only output batches awaiting delivery',
  operations: [
    operation({
      ...runFile,
      verb: 'get',
      id: 'required',
      summary: 'Read all pending outputs without acknowledging them',
      args: z.strictObject({}),
      result: z.strictObject({ slot, revision: identifier, outputs: outbox }),
      async run({ env, command }) {
        const { state, revision } = await loadRoom(env, command.resource.id!)
        return { slot: state.slot, revision, outputs: state.outbox }
      },
    }),
    operation({
      ...control,
      verb: 'acknowledge',
      revision: true,
      summary: 'Acknowledge all delivered batches through a saved room number',
      args: z.strictObject({
        through: revision.describe('Last fully delivered engine revision, inclusive'),
        dryRun,
      }),
      result: change,
      async run(call, args) {
        return changeRoom(call, args.dryRun, change, async (room, previous) => {
          // The temporary session claim must not extend the visible upper bound.
          if (args.through > previous.revision)
            reject('network.ack', ['arguments', 'through'], '기록된 방의 저장 번호 이하를 지정하세요.')
          const before = room.revision
          const after = unwrap(await room.acknowledge(args.through))
          if (before === after) return undefined
          return {}
        })
      },
    }),
  ],
}
export const roomResources = [rooms, queue]
