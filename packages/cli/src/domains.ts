import { z } from 'zod'
import { compileDomain, domainSchema, seconds, sweepSphere, type Receipt } from './core.js'
import { passThrough, readFile, runFile, state } from './contracts.js'
import { auxiliarySource, readSource, source } from './input.js'
import {
  elapsed,
  entityId,
  eventFields,
  observe,
  play,
  prepare,
  program,
  type Playback,
} from './program.js'
import { checkCancelled, ObservedFailure, reject, text, type Environment } from './protocol.js'
import { operation, type Resource } from './registry.js'

const point = z.tuple([z.number(), z.number(), z.number()])
const contact = z.strictObject({ fraction: z.number(), normal: point, point })
const geometry = z.strictObject({
  from: point,
  to: point,
  radius: domainSchema.shape.commands.element.options[1].shape.radius,
  center: point,
  bodyRadius: domainSchema.shape.bodies.element.shape.radius,
})
const actions = z
  .array(z.strictObject({ command: entityId, at: z.union([text, z.number()]) }))
  .min(1)
  .max(4096)
const hit = contact.extend({ entity: entityId })
export const receipt = z.strictObject({
  command: entityId,
  contact: hit.optional(),
  outputs: eventFields.outputs,
  presentation: z.array(
    z.strictObject({ output: eventFields.outputs.element, route: domainSchema.shape.routes.element }),
  ),
})
const execution = z.strictObject({
  kind: z.literal('domain'),
  state,
  seed: z.uint32(),
  actions: z.array(receipt.pick({ command: true, contact: true }).extend({ time: z.number() })),
  presentation: receipt.shape.presentation,
  ...eventFields,
})
const schedule = text.describe('Ordered JSON or YAML records with at and command')
const options = z.strictObject(play).omit({ data: true })

async function runDomain(env: Environment, args: Playback & { actions?: string }, id?: string) {
  const data = await program(env, args, 'domain')
  if (data.kind !== 'domain') return reject('input.kind', ['kind'], '도메인 선언이 필요합니다.')
  const { domain, seed, clock } = data
  const sequence = args.actions
    ? (await auxiliarySource(env, args.actions, 'actions')).interpret(actions.parse)
    : []
  const steps = sequence.map(({ at, command }, i) => ({
    command,
    at: elapsed(String(at), clock, ['actions', i, 'at']),
  }))
  for (const [i, item] of steps.entries()) {
    if (i && steps[i - 1].at > item.at)
      reject('actions.order', ['actions', i, 'at'], '시간 순서대로 명령을 지정하세요.')
    if (!domain.ir.commands.some((op) => op.id === item.command))
      reject('domain.command', ['actions', i, 'command'], '등록되지 않은 도메인 명령입니다.', {
        id: item.command,
      })
  }
  const until = args.at ? data.at : seconds(Math.max(data.at, steps.at(-1)?.at ?? 0))
  if (id) steps.push({ at: until, command: id })
  const events = observe(args.trace, undefined, data.diagnose)
  const run = prepare(data, events.observers)
  const port = domain.connect(run)
  const completed: (Pick<Receipt, 'command' | 'contact'> & { time: number })[] = []
  function report() {
    const observed = events.report()
    return {
      kind: 'domain',
      seed,
      state: run.inspect(),
      actions: completed,
      ...observed,
      presentation: domain.present(observed.outputs),
    }
  }
  function advance(at: number) {
    checkCancelled(env.signal)
    const result = run.tryAdvanceTo(at)
    if (!result.ok) throw new ObservedFailure(result.error, report(), data.diagnose(result.error))
  }
  try {
    for (const { at, command } of steps) {
      if (at > until) break
      advance(at)
      const result = port.act(command)
      if (!result.ok) throw new ObservedFailure(result.error, report(), data.diagnose(result.error))
      const { contact } = result.value
      completed.push({ command, time: run.time, ...(contact && { contact }) })
    }
    advance(until)
    return report()
  } finally {
    run.dispose()
  }
}

const domain: Resource = {
  kind: 'domain',
  aliases: ['domains'],
  identifier: entityId,
  summary: 'A game with spatial commands, bindings and presentation routes',
  schemas: { domain: domainSchema, actions },
  operations: [
    operation({
      ...readFile,
      verb: 'validate',
      summary: 'Check game links, body layers, events and routes',
      args: z.strictObject({ ...source, passThrough }),
      result: z.union([
        z.strictObject({
          valid: z.literal(true),
          commands: z.array(entityId),
          bodies: z.int(),
          routes: z.int(),
        }),
        domainSchema,
      ]),
      async run({ env }, args) {
        const { ir } = (await readSource(env, args)).interpret(compileDomain)
        if (args.passThrough) return ir
        return {
          valid: true,
          commands: ir.commands.map((op) => op.id),
          bodies: ir.bodies.length,
          routes: ir.routes.length,
        }
      },
    }),
    operation({
      ...readFile,
      verb: 'compile',
      summary: 'Compile a self-contained domain',
      args: z.strictObject({ ...source, passThrough }),
      result: domainSchema,
      run: async ({ env }, args) => (await readSource(env, args)).interpret(compileDomain).ir,
    }),
    operation({
      ...readFile,
      verb: 'explain',
      summary: 'Inspect runtime links, commands and the game graph',
      args: z.strictObject(source),
      result: domainSchema
        .omit({ game: true })
        .extend({ graph: z.record(z.string(), z.array(z.json())) }),
      async run({ env }, args) {
        const plan = (await readSource(env, args)).interpret(compileDomain)
        const { game: _, ...spec } = plan.ir
        return { ...spec, graph: plan.game.graph }
      },
    }),
    operation({
      ...runFile,
      verb: 'simulate',
      id: 'optional',
      summary: 'Simulate to --at, then optionally dispatch one domain command',
      args: options,
      result: execution,
      run: ({ env, command }, args) => runDomain(env, args, command.resource.id),
    }),
    operation({
      ...runFile,
      verb: 'replay',
      summary: 'Replay scheduled commands after game inputs at each timestamp',
      args: options.extend({ actions: schedule }),
      result: execution,
      run: ({ env }, args) => runDomain(env, args),
    }),
  ],
}
const contacts: Resource = {
  kind: 'contact',
  aliases: ['contacts'],
  summary: 'Continuous segment versus sphere contact',
  schemas: { contact: geometry },
  operations: [
    operation({
      ...readFile,
      verb: 'query',
      summary: 'Compute the first contact in consistent caller units, or null for a miss',
      args: z.strictObject(source),
      result: z.strictObject({ contact: contact.nullable() }),
      async run({ env }, args) {
        const { from, to, radius, center, bodyRadius } = (await readSource(env, args)).interpret(
          geometry.parse,
        )
        return { contact: sweepSphere(from, to, radius, center, bodyRadius) ?? null }
      },
    }),
  ],
}
export const domainResources = [domain, contacts]
