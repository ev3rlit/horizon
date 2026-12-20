import { z } from 'zod'
import {
  acceptsArgument,
  commandInputSchema,
  compileClock,
  compileDomain,
  domainSchema,
  seconds,
  sweepSphere,
  type DomainPlan,
  type Receipt,
} from './core.js'
import { readSession } from './checkpoints.js'
import { graph, passThrough, readFile, runFile, state } from './contracts.js'
import { readOperand, located, readSource, source } from './input.js'
import { overlaidSource, remapSource } from './locations.js'
import {
  elapsed,
  entityId,
  eventFields,
  observationLimit,
  completeOutputs,
  observe,
  play,
  prepare,
  program,
  type Playback,
} from './program.js'
import {
  checkCancelled,
  inputFile,
  ObservedFailure,
  reject,
  text,
  type Environment,
} from './protocol.js'
import { operation, type Resource, type IdentifierQuery } from './registry.js'

const point = z.tuple([z.number(), z.number(), z.number()])
const contact = z.strictObject({ fraction: z.number(), normal: point, point })
const geometry = z.strictObject({
  from: point,
  to: point,
  radius: domainSchema.shape.commands.element.options[1].shape.radius,
  center: point,
  bodyRadius: domainSchema.shape.bodies.element.shape.radius,
})
export const argument = domainSchema.shape.commands.element.options[0].shape.value
  .describe('Supply a number or all declared public fields as a JSON object')
  .optional()
export type ActionValue = z.output<typeof argument>
const actions = z
  .array(z.strictObject({ command: entityId, at: z.union([text, z.number()]), value: argument }))
  .min(1)
  .max(4096)
export const hit = contact.extend({ entity: entityId })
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
  actions: z.array(
    receipt.pick({ command: true, contact: true }).extend({ time: z.number(), value: argument }),
  ),
  presentation: receipt.shape.presentation,
  ...eventFields,
})
const schedule = inputFile(
  'Ordered JSON or YAML records with at, command and an optional value (- for stdin)',
)
const options = z.strictObject(play).omit({ data: true, plugins: true })

const reportOptions = options.extend({ emit: z.enum(['report', 'outputs']).optional(), passThrough })
const emitConditions = [{ when: 'emit', is: 'outputs', then: { exclude: ['trace'] } }]
const reportResult = z.union([execution, eventFields.outputs.max(observationLimit)])

function scheduleSteps(
  input: Awaited<ReturnType<typeof readSource>>,
  domain: DomainPlan,
  clock?: ReturnType<typeof compileClock>,
  checkValues = false,
) {
  const sequence = input.interpret(actions.parse)
  const diagnose = overlaidSource(input.diagnose, ['actions'], input.diagnose)
  const commands = new Map(domain.ir.commands.map((op) => [op.id, op]))
  return located(diagnose, () => {
    const steps = sequence.map(({ at, ...rest }, i) => ({
      ...rest,
      at: elapsed(String(at), clock, ['actions', i, 'at']),
    }))
    for (const [i, item] of steps.entries()) {
      if (i && steps[i - 1].at > item.at)
        reject('actions.order', ['actions', i, 'at'], '시간 순서대로 명령을 지정하세요.')
      const op = commands.get(item.command)
      if (!op)
        reject('domain.command', ['actions', i, 'command'], '등록되지 않은 도메인 명령입니다.', {
          id: item.command,
        })
      if (checkValues && !acceptsArgument(op.input, item.value))
        reject('domain.argument', ['actions', i, 'value'], '이 명령에 허용한 값이 아닙니다.', {
          id: op.id,
          committed: false,
        })
    }
    return { steps, sequence }
  })
}
export const validateActions = operation({
  ...readFile,
  verb: 'validate',
  summary: 'Check a domain schedule, including every argument, without dispatching',
  args: z.strictObject({
    ...source,
    domain: inputFile('Domain declaration (- for stdin)'),
    clock: play.clock,
    passThrough,
  }),
  result: z.union([
    actions,
    z.strictObject({ valid: z.literal(true), actions: z.int(), until: z.number() }),
  ]),
  async run({ env }, args) {
    const target = (await readOperand(env, args.domain, 'domain')).interpret(compileDomain)
    const clock = args.clock
      ? (await readOperand(env, args.clock, 'clock')).interpret(compileClock)
      : undefined
    const { steps, sequence } = scheduleSteps(await readSource(env, args), target, clock, true)
    return args.passThrough ? sequence : { valid: true, actions: steps.length, until: steps.at(-1)!.at }
  },
})

async function runDomain(
  env: Environment,
  args: Playback & { actions?: string; value?: ActionValue; emit?: 'outputs' | 'receipt' | 'report' },
  dispatch?: { id: string; response: 'report' | 'receipt' },
) {
  const id = dispatch?.id
  if (args.value !== undefined && !id)
    reject('identifier.required', ['resource', 'id'], '값을 적용할 명령을 지정하세요.')
  const data = await program(env, args, 'domain')
  if (data.kind !== 'domain') return reject('input.kind', ['kind'], '도메인 선언이 필요합니다.')
  const { domain, seed, clock } = data
  const input = args.actions ? await readOperand(env, args.actions, 'actions') : undefined
  // Replay delegates values to act at their actual dispatch time so a rejected
  // action keeps the previously observed state and does not run future steps.
  const steps = input ? scheduleSteps(input, domain, clock).steps : []
  const until = args.at ? data.at : seconds(Math.max(data.at, steps.at(-1)?.at ?? 0))
  if (id) steps.push({ at: until, command: id, value: args.value })
  const events = observe(args.trace, undefined, data.diagnose)
  const run = prepare(data, events.observers)
  const port = domain.connect(run)
  const completed: (Pick<Receipt, 'command' | 'contact'> & { time: number; value?: ActionValue })[] = []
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
    if (!result.ok)
      throw new ObservedFailure(
        result.error,
        { ...report(), replayCursor: run.replayCursor },
        data.diagnose(result.error),
      )
  }
  try {
    for (const [index, { at, command, value }] of steps.entries()) {
      if (at > until) break
      advance(at)
      const result = port.act(command, value)
      if (!result.ok) {
        const error = result.error
        const invalid =
          error.code === 'domain.argument' ||
          error.code === 'physics.miss' ||
          error.code === 'domain.command'
        const locations = invalid
          ? input &&
            remapSource(input.diagnose, input.diagnose, (path) =>
              error.code === 'domain.argument'
                ? [index, ...(path[0] === 'value' ? path : ['value'])]
                : [index, 'command'],
            )(error)
          : data.diagnose(error)
        throw new ObservedFailure(error, { ...report(), replayCursor: run.replayCursor }, locations)
      }
      // Only act knows which outputs were committed by this command. The
      // observers also include replay and timer outputs at the same tick.
      if (dispatch?.response === 'receipt')
        return args.emit === 'outputs' ? result.value.outputs : result.value
      const { contact } = result.value
      completed.push({
        command,
        time: run.time,
        ...(value !== undefined && { value }),
        ...(contact && { contact }),
      })
    }
    advance(until)
    return args.emit === 'outputs' ? completeOutputs(events.report()) : report()
  } finally {
    run.dispose()
  }
}

export const simulateAction = operation({
  ...runFile,
  verb: 'simulate',
  id: 'required',
  summary: 'Collect the receipt or just the outputs of one command after advancing a temporary domain',
  args: options
    .omit({ trace: true })
    .extend({ value: argument, emit: z.enum(['receipt', 'outputs']).optional(), passThrough }),
  result: z.union([receipt, receipt.shape.outputs]),
  run: ({ env, command }, args) =>
    runDomain(env, args, { id: command.resource.id!, response: 'receipt' }),
})

export async function actionIdentifiers({ env, session, file }: IdentifierQuery) {
  if (session) return (await readSession(env, session)).value.domain?.commands.map((c) => c.id) ?? []
  if (!file) return []
  return (await readSource(env, { file })).interpret(compileDomain).ir.commands.map((c) => c.id)
}
const domain: Resource = {
  kind: 'domain',
  aliases: ['domains'],
  identifiers: actionIdentifiers,
  identifier: entityId,
  summary: 'A game with spatial commands, bindings and presentation routes',
  schemas: { domain: domainSchema, actions, 'command-input': commandInputSchema },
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
      result: domainSchema.omit({ game: true }).extend({ graph }),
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
      args: reportOptions.extend({ value: argument }),
      conditions: emitConditions,
      result: reportResult,
      run: ({ env, command }, args) => {
        const id = command.resource.id
        return runDomain(env, args, id ? { id, response: 'report' } : undefined)
      },
    }),
    operation({
      ...runFile,
      verb: 'replay',
      summary: 'Replay scheduled commands after game inputs at each timestamp',
      args: reportOptions.extend({ actions: schedule }),
      conditions: emitConditions,
      result: reportResult,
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
