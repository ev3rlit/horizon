import { z } from 'zod'
import {
  asIssue,
  err,
  issue,
  networkActionSchema,
  compileClock,
  microseconds,
  readSave,
  networkCommandSchema,
  networkSchema,
  protocolSchema,
  ref,
  remote,
  replaySchema,
  replica,
  seconds,
  snapshotPacket,
} from './core.js'
import { passThrough, readFile, runFile } from './contracts.js'
import { auxiliarySource, checkOperands, located, readOperand, readSource, source } from './input.js'
import { overlaidSource } from './locations.js'
import { composeNetwork, readNetwork, replicationResources } from './replication.js'
import { elapsed, entityId, play } from './program.js'
import {
  checkCancelled,
  ObservedFailure,
  parse,
  reject,
  text,
  unwrap,
  type Environment,
} from './protocol.js'
import { operation, type Resource } from './registry.js'

const field = networkCommandSchema.shape.field
const at = z.union([text, z.number()])
const sequenceNumber = networkActionSchema.shape.sequence
const delivery = {
  onUnavailable: z
    .literal('confirm')
    .describe('Reconnect and confirm the original request after exhausting retries')
    .optional(),
  repeat: z.int().min(1).max(3).describe('Re-send this same request, including its sequence').optional(),
  lostReplies: z
    .int()
    .min(0)
    .max(3)
    .describe('Drop the first N receipts on this in-process link')
    .optional(),
}
const actions = z
  .array(
    z.discriminatedUnion('kind', [
      z.strictObject({
        kind: z.literal('send'),
        at,
        field,
        value: z.number(),
        prediction: z.number().optional(),
        ...delivery,
      }),
      networkActionSchema.pick({ kind: true, id: true, value: true }).extend({ at, ...delivery }),
      z.strictObject({ kind: z.literal('confirm'), at, sequence: sequenceNumber }),
      z.strictObject({ kind: z.literal('sync'), at }),
      z.strictObject({ kind: z.literal('sample'), at, field, time: at }),
      z.strictObject({ kind: z.literal('reconnect'), at }),
    ]),
  )
  .min(1)
  .max(1024)
const options = z.strictObject({
  ...source,
  peer: entityId.describe('Local projection for this peer'),
  replay: play.replay,
  at: play.at,
  clock: play.clock,
  seed: play.seed,
  save: text.describe('Trusted portable save file (- for stdin)').optional(),
  serverId: entityId.describe('New server session ID, required when resuming a save').optional(),
})
const replayOptions = options.extend({
  actions: text.describe('Ordered steps for this replica').optional(),
})
const corrections = z.array(z.strictObject({ field, predicted: z.number(), actual: z.number() }))
const confirmation = z.strictObject({
  epoch: networkActionSchema.shape.epoch,
  tick: snapshotPacket.shape.tick,
})
const step = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('send'),
    sequence: z.int(),
    predicted: z.number(),
    deliveries: z.int().positive().optional(),
    confirmation: confirmation.optional(),
  }),
  networkActionSchema
    .pick({ kind: true, id: true, value: true, sequence: true })
    .extend({ deliveries: z.int().positive(), confirmation: confirmation.optional() }),
  confirmation.extend({ kind: z.literal('confirm'), sequence: sequenceNumber }),
  z.strictObject({ kind: z.literal('sync'), corrections }),
  z.strictObject({ kind: z.literal('reconnect'), corrections }),
  z.strictObject({ kind: z.literal('sample'), value: z.number() }),
])
const replayResult = z.strictObject({
  peer: entityId,
  tick: z.int(),
  processed: z.int(),
  epoch: z.int(),
  cursor: z.int(),
  values: z.record(field, z.number()),
  actions: snapshotPacket.shape.actions,
  steps: z.array(step),
  corrections,
})

function signal(key: string) {
  const [entity, component] = key.split('.')
  return ref(entity, component)
}
async function playback(env: Environment, args: Omit<z.output<typeof replayOptions>, 'peer'>) {
  if (args.save) {
    if (!args.serverId)
      reject('input.required', ['arguments', 'serverId'], '저장 파일을 복원할 새 서버 ID를 지정하세요.')
    for (const key of ['seed', 'replay'] as const) {
      if (args[key] !== undefined)
        reject('input.conflict', ['arguments', key], '저장 파일의 시드와 재생 입력을 사용하세요.')
    }
  }
  checkOperands(args, { save: args.save })
  const plan = await readNetwork(env, args)
  const saved = args.save ? await readOperand(env, args.save, 'save') : undefined
  const snapshot = saved?.interpret(readSave).snapshot
  const start = snapshot ? microseconds(snapshot.tick) : seconds(0)
  const clock = args.clock
    ? (await auxiliarySource(env, args.clock, 'clock')).interpret(compileClock)
    : undefined
  const inputs = args.replay
    ? (await auxiliarySource(env, args.replay, 'replay')).interpret(replaySchema.parse)
    : []
  const list = args.actions ? await auxiliarySource(env, args.actions, 'actions') : undefined
  const diagnose = list && overlaidSource(list.diagnose, ['actions'], list.diagnose)
  const sequence =
    list && diagnose
      ? located(diagnose, () => {
          const steps = parse(actions, list.value, ['actions']).map((item, i) => {
            const path = ['actions', i, 'at']
            const at = elapsed(String(item.at), clock, path)
            return item.kind === 'sample'
              ? { ...item, at, time: elapsed(String(item.time), clock, ['actions', i, 'time']) }
              : { ...item, at }
          })
          for (const [i, item] of steps.entries()) {
            if (i && steps[i - 1].at > item.at)
              reject('actions.order', ['actions', i, 'at'], '시간 순서대로 입력하세요.')
          }
          return steps
        })
      : []
  const at = args.at
    ? elapsed(args.at, clock)
    : seconds(Math.max(start, inputs.at(-1)?.at ?? 0, sequence.at(-1)?.at ?? 0))
  checkCancelled(env.signal)
  const server = args.serverId ?? 'inspector'
  const host =
    snapshot && saved
      ? located(saved.diagnose, () => unwrap(plan.resume(server, snapshot)))
      : plan.server(server, { inputs, seed: args.seed ?? 0 })
  return { at, sequence, diagnose, host }
}

/** A fresh, private engine server and replica per invocation. Only a published
 * snapshot may introduce field names into the client report. */
async function replayPeer(
  env: Environment,
  peer: string,
  { host, at, sequence, diagnose }: Awaited<ReturnType<typeof playback>>,
) {
  const client = replica(peer)
  let names: string[] = []
  let lost = 0,
    deliveries = 0
  let deniedReceipt: { epoch: number; tick: number; sequence: number } | undefined
  let unconfirmed: { kind: 'act' | 'command'; sequence: number; deliveries: number } | undefined
  const link = remote(client, async (message, signal) => {
    checkCancelled(signal)
    const reply = host.exchange(peer, message)
    // Loss happens after the host accepted the request. The core's remote
    // transport owns retry policy and reuses the same detached request.
    if (reply.ok && reply.value.kind === 'receipt') {
      deliveries++
      if (lost > 0) {
        lost--
        return err(issue('network.unavailable', { phase: 'effect' }))
      }
    }
    if (reply.ok && reply.value.kind === 'snapshot') names = reply.value.fields.map((row) => row.field)
    return reply
  })
  const steps: z.output<typeof step>[] = []
  function report(corrections: z.output<typeof replayResult>['corrections'] = []) {
    const { tick, processed, epoch, cursor } = client
    const values = Object.fromEntries(names.map((name) => [name, client.authoritative(signal(name))]))
    const actions = client.actions()
    return {
      peer,
      tick,
      processed,
      epoch,
      cursor,
      values,
      steps,
      corrections,
      ...(actions.length && { actions }),
      ...(unconfirmed && { unconfirmed }),
      ...(deniedReceipt && { confirmation: deniedReceipt }),
    }
  }
  const task = { signal: env.signal }
  type Write = Parameters<typeof link.send>[0]
  const requests = new Map<number, Write>()
  async function confirm(request: Write) {
    const { result, epoch, tick, sequence } = unwrap(await link.confirm(request, task))
    unconfirmed = undefined
    if (!result.ok) deniedReceipt = { epoch, tick, sequence }
    unwrap(result)
    return { epoch, tick }
  }
  async function send(request: Write, options: z.output<z.ZodObject<typeof delivery>>) {
    requests.set(request.sequence, request)
    lost = options.lostReplies ?? 0
    deliveries = 0
    for (let n = 0; n < (options.repeat ?? 1); n++) {
      const result = await link.send(request, task)
      if (!result.ok && result.error.code === 'network.unavailable') {
        unconfirmed = { kind: request.kind, sequence: request.sequence, deliveries }
        if (options.onUnavailable === 'confirm') {
          unwrap(await link.join(task))
          return { deliveries, confirmation: await confirm(request) }
        }
      }
      unwrap(unwrap(result).result)
    }
    return { deliveries }
  }
  try {
    unwrap(await link.join(task))
    for (const [i, action] of sequence.entries()) {
      if (action.at > at) break
      checkCancelled(env.signal)
      try {
        unwrap(host.advanceTo(action.at))
        switch (action.kind) {
          case 'sync': {
            const { corrections } = unwrap(await link.sync(task))
            steps.push({ kind: action.kind, corrections })
            break
          }
          case 'reconnect': {
            const { corrections } = unwrap(await link.join(task))
            steps.push({ kind: action.kind, corrections })
            break
          }
          case 'confirm': {
            const request = requests.get(action.sequence)
            if (!request)
              reject('actions.request', ['sequence'], '이 재생에서 전송한 요청 번호를 지정하세요.')
            steps.push({ kind: 'confirm', sequence: action.sequence, ...(await confirm(request)) })
            break
          }
          case 'sample': {
            const value = client.sample(signal(action.field), action.time)
            if (value === undefined) reject('network.hidden', ['field'], '복제본에 이 필드가 없습니다.')
            steps.push({ kind: action.kind, value })
            break
          }
          case 'send': {
            const target = signal(action.field)
            const request = unwrap(client.command(target, action.value, action.prediction))
            const predicted = client.read(target)!
            const delivery = await send(request, action)
            steps.push({
              kind: action.kind,
              sequence: request.sequence,
              predicted,
              ...(action.lostReplies !== undefined && delivery),
            })
            break
          }
          case 'act': {
            const request = unwrap(client.act(action.id, action.value))
            const delivery = await send(request, action)
            steps.push({
              kind: action.kind,
              id: request.id,
              ...(request.value !== undefined && { value: request.value }),
              sequence: request.sequence,
              ...delivery,
            })
            break
          }
        }
      } catch (error) {
        const detail = asIssue(error)
        let suffix = detail.path
        if (!suffix.length) {
          if (detail.code === 'runtime.time') suffix = ['at']
          if (action.kind === 'confirm') suffix = ['sequence']
          if (action.kind === 'act' && detail.code === 'network.argument') suffix = ['value']
          if (action.kind === 'act' && detail.code === 'network.authority') suffix = ['id']
        }
        const problem = { ...detail, path: ['actions', i, ...suffix] }
        throw new ObservedFailure(problem, report(), diagnose?.(problem))
      }
    }
    unwrap(host.advanceTo(at))
    const { corrections } = unwrap(await link.sync(task))
    return report(corrections)
  } finally {
    if (client.online) await link.leave()
  }
}

export const networkCapture = z.strictObject({
  network: text.describe('Local network authority declaration (- for stdin)').optional(),
  ...replayOptions.pick({
    replay: true,
    clock: true,
    at: true,
    seed: true,
    serverId: true,
    actions: true,
  }).shape,
  peer: entityId.describe('Peer delivering the requested actions').optional(),
})

/** Capturing a trusted authority is distinct from asking a replica for a
 * projection. Save bytes include the full game and must stay with the host. */
export async function captureNetwork(env: Environment, args: z.output<typeof networkCapture>) {
  const { network, peer, actions, replay, clock, at, seed, serverId } = args
  if (!network) reject('input.required', ['arguments', 'network'], '네트워크 선언을 지정하세요.')
  if (!!peer !== !!actions)
    reject('input.required', ['arguments', peer ? 'actions' : 'peer'], '피어와 입력을 함께 지정하세요.')
  const data = await playback(env, { file: network, actions, replay, clock, at, seed, serverId })
  try {
    if (peer) await replayPeer(env, peer, data)
    else unwrap(data.host.advanceTo(data.at))
    return data.host.snapshot()
  } finally {
    data.host.dispose()
  }
}

const resource: Resource = {
  kind: 'network',
  aliases: ['networks'],
  summary: 'Replication policies and offline peer views',
  schemas: {
    network: networkSchema,
    'network-actions': actions,
    'network-grants': networkSchema.shape.grants.unwrap(),
    'replication-fields': networkSchema.shape.fields,
  },
  operations: [
    operation({
      ...readFile,
      verb: 'validate',
      summary: 'Check field authority and server rule dependencies',
      args: z.strictObject({ ...source, passThrough }),
      result: z.union([networkSchema, z.strictObject({ valid: z.literal(true), fields: z.int() })]),
      async run({ env }, args) {
        const { ir } = await readNetwork(env, args)
        return args.passThrough ? ir : { valid: true, fields: ir.fields.length }
      },
    }),
    operation({
      ...readFile,
      verb: 'compile',
      summary: 'Return the complete linked network declaration',
      args: z.strictObject({ ...source, passThrough }),
      result: networkSchema,
      async run({ env }, args) {
        return (await readNetwork(env, args)).ir
      },
    }),
    composeNetwork,
    operation({
      ...runFile,
      verb: 'inspect',
      summary: 'Inspect only the fields and actions published to one local peer',
      args: options,
      result: snapshotPacket,
      async run({ env }, args) {
        const { at, host } = await playback(env, args)
        try {
          unwrap(host.advanceTo(at))
          return unwrap(host.join(args.peer))
        } finally {
          host.dispose()
        }
      },
    }),
    operation({
      ...runFile,
      verb: 'replay',
      summary: 'Exercise commands, interpolation and reconnect on an in-process link',
      args: replayOptions,
      result: replayResult,
      async run({ env }, args) {
        if (!args.replay && !args.actions && !args.save)
          reject(
            'input.required',
            ['arguments', 'replay'],
            '재생 파일, 저장 파일 또는 피어 입력을 지정하세요.',
          )
        const data = await playback(env, args)
        try {
          return await replayPeer(env, args.peer, data)
        } finally {
          data.host.dispose()
        }
      },
    }),
  ],
}
const protocol: Resource = {
  kind: 'protocol',
  summary: 'Engine replication request or reply',
  schemas: { protocol: protocolSchema },
  operations: [
    operation({
      ...readFile,
      verb: 'validate',
      summary: 'Check the shape of a network message without sending it',
      args: z.strictObject({ ...source, passThrough }),
      result: z.union([protocolSchema, z.strictObject({ valid: z.literal(true), kind: z.string() })]),
      async run({ env }, args) {
        const packet = (await readSource(env, args)).interpret(protocolSchema.parse)
        const kind = 'kind' in packet ? packet.kind : packet.ok ? packet.value.kind : 'error'
        return args.passThrough ? packet : { valid: true, kind }
      },
    }),
  ],
}
export const networkResources = [resource, protocol, ...replicationResources]
