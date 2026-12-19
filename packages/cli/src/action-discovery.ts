import { z } from 'zod'
import {
  compileDomain,
  compileNetworkResult,
  domainSchema,
  projectRoom,
  replica,
  roomSchema,
  snapshotPacket,
} from './core.js'
import { inspectSession } from './checkpoints.js'
import { passThrough, runFile } from './contracts.js'
import { actionIdentifiers } from './domains.js'
import { actionValueSchema } from './event-fields.js'
import { readSource, source } from './input.js'
import { networkView } from './network.js'
import { entityId } from './program.js'
import { reject, unwrap, type Environment } from './protocol.js'
import { operation, type IdentifierQuery } from './registry.js'
import { loadRoom } from './room-storage.js'

const options = z.strictObject({
  ...source,
  room: roomSchema.shape.slot.describe('Named local room, requires --peer').optional(),
  peer: entityId.describe('Peer for a network or room, or expected packet recipient').optional(),
  passThrough,
})
type Inputs = z.output<typeof options>
const granted = snapshotPacket.shape.actions.unwrap()
const commands = domainSchema.shape.commands

/** Only the authoritative projection or a checked snapshot can expose
 * peer commands. Never infer grants by looking at host-side defaults. */
async function list(env: Environment, args: Inputs, session?: string) {
  const { room, peer, file, stdin, inputFormat } = args
  if (session) {
    if (room || peer || file || stdin || inputFormat)
      reject(
        'context.session',
        ['context', 'session'],
        '도메인 세션과 다른 입력을 함께 지정할 수 없습니다.',
      )
    return inspectSession(
      env,
      session,
      (_, doc) =>
        doc.domain?.commands ??
        reject('session.domain', ['context', 'session'], '도메인 세션이 필요합니다.'),
    )
  }
  if (room) {
    if (file || stdin || inputFormat)
      reject('input.conflict', ['arguments', 'file'], '방과 입력 파일을 함께 지정할 수 없습니다.')
    if (!peer) reject('input.required', ['arguments', 'peer'], '방을 조회할 피어를 지정하세요.')
    const saved = await loadRoom(env, room)
    const view = saved.source.interpret((raw) => unwrap(projectRoom(raw, peer)))
    return snapshotPacket.parse(view).actions ?? []
  }
  const input = await readSource(env, args)
  const raw = input.value
  if (raw && typeof raw === 'object' && 'kind' in raw) {
    if (raw.kind === 'snapshot')
      return input.interpret((value) => {
        const packet = snapshotPacket.parse(value)
        const client = replica(peer ?? packet.peer)
        unwrap(client.accept(packet))
        return client.actions()
      })
    if (raw.kind === 'network') {
      if (!peer) reject('input.required', ['arguments', 'peer'], '네트워크를 조회할 피어를 지정하세요.')
      const plan = input.interpret((value) => unwrap(compileNetworkResult(value)))
      const view = await networkView(env, { peer }, plan)
      return snapshotPacket.parse(view).actions ?? []
    }
  }
  if (peer)
    reject(
      'input.conflict',
      ['arguments', 'peer'],
      '피어 조회에는 네트워크·방 또는 피어 스냅샷을 사용하세요.',
    )
  return input.interpret(compileDomain).ir.commands
}

export async function visibleActions(query: IdentifierQuery) {
  const { env, room, peer, session, file } = query
  if (session) return room || peer ? [] : actionIdentifiers(query)
  if (!room && !file) return []
  if ((room || peer) && !env.permissions.includes('execute')) return []
  return (await list(env, { file, peer, room })).map((op) => op.id)
}

export const actionDiscovery = [
  operation({
    ...runFile,
    verb: 'get',
    session: 'optional',
    summary: 'List domain commands or actions published to one peer',
    args: options,
    result: z.union([commands, granted]),
    run: ({ command, env }, args) => list(env, args, command.context.session),
  }),
  operation({
    ...runFile,
    verb: 'describe',
    session: 'optional',
    id: 'required',
    summary: 'Inspect a command or project the schema of its explicitly supplied value',
    args: options.extend({
      emit: z.literal('schema').describe('Return only the JSON Schema of --value').optional(),
    }),
    result: z.union([commands.element, granted.element, z.record(z.string(), z.json())]),
    async run({ env, command }, args) {
      const id = command.resource.id!
      const action = (await list(env, args, command.context.session)).find((item) => item.id === id)
      if (!action)
        reject('domain.command', ['resource', 'id'], '사용할 수 있는 명령이 없습니다.', { id })
      return args.emit === 'schema' ? actionValueSchema(action.input) : action
    },
  }),
]
