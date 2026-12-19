import { z } from 'zod'
import {
  asIssue,
  compileClock,
  compileNetworkResult,
  network,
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
import { readAuxiliary, readDocument, source } from './input.js'
import { elapsed, entityId, play, program } from './program.js'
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
const actions = z
  .array(
    z.discriminatedUnion('kind', [
      z.strictObject({
        kind: z.literal('send'),
        at,
        field,
        value: z.number(),
        prediction: z.number().optional(),
        repeat: z.int().min(1).max(3).optional(),
      }),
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
})
const replayOptions = options.extend({
  actions: text.describe('Ordered steps for this replica').optional(),
})
const corrections = z.array(z.strictObject({ field, predicted: z.number(), actual: z.number() }))
const step = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('send'), sequence: z.int(), predicted: z.number() }),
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
  steps: z.array(step),
  corrections,
})

function signal(key: string) {
  const [entity, component] = key.split('.')
  return ref(entity, component)
}
async function playback(env: Environment, args: z.output<typeof replayOptions>) {
  const plan = unwrap(compileNetworkResult(await readDocument(env, args)))
  const clock = args.clock ? compileClock(await readAuxiliary(env, args.clock, 'clock')) : undefined
  const inputs = args.replay ? replaySchema.parse(await readAuxiliary(env, args.replay, 'replay')) : []
  const instructions = args.actions
    ? parse(actions, await readAuxiliary(env, args.actions, 'actions'), ['actions'])
    : []
  const sequence = instructions.map((item, i) => {
    const at = elapsed(String(item.at), clock, ['actions', i, 'at'])
    return item.kind === 'sample'
      ? { ...item, at, time: elapsed(String(item.time), clock, ['actions', i, 'time']) }
      : { ...item, at }
  })
  for (const [i, item] of sequence.entries()) {
    if (i && sequence[i - 1].at > item.at)
      reject('actions.order', ['actions', i, 'at'], '시간 순서대로 입력하세요.')
  }
  const at = args.at
    ? elapsed(args.at, clock)
    : seconds(Math.max(inputs.at(-1)?.at ?? 0, sequence.at(-1)?.at ?? 0))
  checkCancelled(env.signal)
  return { at, sequence, host: plan.server('inspector', { inputs, seed: args.seed ?? 0 }) }
}

/** A fresh, private engine server and replica per invocation. Only a published
 * snapshot may introduce field names into the client report. */
async function replayPeer(
  env: Environment,
  peer: string,
  { host, at, sequence }: Awaited<ReturnType<typeof playback>>,
) {
  const client = replica(peer)
  let names: string[] = []
  const link = remote(client, async (message, signal) => {
    checkCancelled(signal)
    const reply = host.exchange(peer, message)
    if (reply.ok && reply.value.kind === 'snapshot') names = reply.value.fields.map((row) => row.field)
    return reply
  })
  const steps: z.output<typeof step>[] = []
  function report(corrections: z.output<typeof replayResult>['corrections'] = []) {
    const { tick, processed, epoch, cursor } = client
    const values = Object.fromEntries(names.map((name) => [name, client.authoritative(signal(name))]))
    return { peer, tick, processed, epoch, cursor, values, steps, corrections }
  }
  const task = { signal: env.signal }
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
            for (let n = 0; n < (action.repeat ?? 1); n++) {
              const receipt = unwrap(await link.send(request, task))
              unwrap(receipt.result)
            }
            steps.push({ kind: action.kind, sequence: request.sequence, predicted })
            break
          }
        }
      } catch (error) {
        const detail = asIssue(error)
        throw new ObservedFailure({ ...detail, path: ['actions', i, ...detail.path] }, report())
      }
    }
    unwrap(host.advanceTo(at))
    const { corrections } = unwrap(await link.sync(task))
    return report(corrections)
  } finally {
    if (client.online) await link.leave()
  }
}

const resource: Resource = {
  kind: 'network',
  aliases: ['networks'],
  summary: 'Replication policies and offline peer views',
  schemas: {
    network: networkSchema,
    'network-actions': actions,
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
        const { ir } = unwrap(compileNetworkResult(await readDocument(env, args)))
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
        return unwrap(compileNetworkResult(await readDocument(env, args))).ir
      },
    }),
    operation({
      ...readFile,
      verb: 'compose',
      summary: 'Attach replication policies to a game',
      args: z.strictObject({ ...source, with: text.describe('Replication fields file'), passThrough }),
      result: networkSchema,
      async run({ env }, args) {
        const game = await program(env, args, 'game')
        const fields = networkSchema.shape.fields.parse(await readAuxiliary(env, args.with, 'with'))
        return unwrap(compileNetworkResult(network(game.plan.ir, fields))).ir
      },
    }),
    operation({
      ...runFile,
      verb: 'inspect',
      summary: 'Inspect only the fields published to one local peer',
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
        if (!args.replay && !args.actions)
          reject('input.required', ['arguments', 'replay'], '재생 파일이나 피어 입력을 지정하세요.')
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
        const packet = protocolSchema.parse(await readDocument(env, args))
        const kind = 'kind' in packet ? packet.kind : packet.ok ? packet.value.kind : 'error'
        return args.passThrough ? packet : { valid: true, kind }
      },
    }),
  ],
}
export const networkResources = [resource, protocol]
