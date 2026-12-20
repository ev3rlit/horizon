import { z } from 'zod'
import {
  changeSchema,
  deliveryReportSchema,
  eventBatchSchema,
  type DeliveryReport,
  compileBehavior,
  type BehaviorDecision,
  compileClock,
  compileGame,
  domainSchema,
  type DomainPlan,
  type Receipt,
  readSave,
  replaySchema,
  restoreGame,
  errorSchema,
  type Simulation,
  type Result,
} from './core.js'
import {
  attached,
  inspectSession,
  readSession,
  reference,
  sessionDocument,
  sessionFile,
  sessionDomain,
  sessionIds,
  validateHistory,
  type Session,
} from './checkpoints.js'
import { changeRecipes } from './change-authoring.js'
import { actionDiscovery, visibleActions } from './action-discovery.js'
import { deliver, onError } from './delivery.js'
import { readFile, runFile, state } from './contracts.js'
import { behaviorResource, behaviorDecision } from './behavior.js'
import { receipt, argument, simulateAction, validateActions, type ActionValue } from './domains.js'
import { documents, publishDocument, expectRevision } from './documents.js'
import { located, readSource, source, type Diagnose } from './input.js'
import { changeOrigins } from './change-origins.js'
import { serializeJSON } from './json.js'
import { watchEvents } from './watch.js'
import { eventDiscovery, eventIdentifiers, eventSchemas } from './event-fields.js'
import { journal, sessionRef, type Action } from './journal.js'
import { advance, atOrTick, calendarReading, elapsed, play, prepare, program, tick } from './program.js'
import { checkCancelled, name, ObservedFailure, reject, text, type Environment } from './protocol.js'
import { operation, type Call, type Resource } from './registry.js'

const dryRun = z.boolean().describe('Validate and preview without publishing a session').optional()
const control = {
  effect: 'control',
  permissions: ['read', 'filesystem', 'execute', 'control'],
  previewPermissions: ['read', 'filesystem', 'execute', 'preview'],
  revision: true,
} as const
const editReport = z.strictObject({
  generation: z.int().positive(),
  spawned: z.array(z.string()),
  despawned: z.array(z.string()),
  cancelledWaits: z.int().nonnegative(),
})
const statusSchema = sessionRef.extend({
  structureRevision: z
    .uint32()
    .positive()
    .describe('Engine generation expected by atRevision in structural changes'),
  tick,
  state,
  worldTime: z.string().optional(),
  clockError: errorSchema.optional(),
})
const publication = statusSchema.extend({
  baseRevision: z.string().nullable(),
  applied: z.boolean(),
  edit: editReport.optional(),
  receipt: receipt.optional(),
  decision: behaviorDecision.optional(),
})
const batched = publication.extend({ delivery: deliveryReportSchema })
function status(run: Simulation, doc: Session, revision: string) {
  const calendar = doc.clock && calendarReading(compileClock(doc.clock), run)
  return {
    ...reference(doc, revision),
    structureRevision: run.generation,
    tick: run.tick,
    state: run.inspect(),
    ...(calendar && (calendar.clockError ? calendar : { worldTime: calendar.time })),
  }
}
function acceptance(run: Simulation, log: ReturnType<typeof journal>) {
  return <T>(result: Result<T>) => {
    if (!result.ok)
      throw new ObservedFailure(result.error, {
        applied: false,
        tick: run.tick,
        state: run.inspect(),
        replayCursor: run.replayCursor,
        ...log.pending(),
      })
    return result.value
  }
}

type Candidate = {
  id: string
  run: Simulation
  log: ReturnType<typeof journal>
  generation: number
  clock?: Session['clock']
  previous?: Session
  action: Action
  baseRevision: string | null
  dryRun?: boolean
  edit?: z.output<typeof editReport>
  changes?: z.output<typeof changeSchema>
  receipt?: Receipt
  argument?: ActionValue
  delivery?: DeliveryReport
  decision?: BehaviorDecision
  domain?: Session['domain']
}
/** Seal and reopen the candidate before exposing the new state. Never publish on
 * an engine failure, a stale base, a cancelled command or a failed round-trip. */
async function publish(env: Environment, candidate: Candidate) {
  const { id, run, generation, clock, action, baseRevision, dryRun, log, edit } = candidate
  checkCancelled(env.signal)
  if (candidate.decision) log.selected(candidate.decision)
  if (candidate.changes) log.edited(candidate.changes, run.time)
  const checkpoint = run.snapshot()
  const start = restartInputs(candidate.previous, action, checkpoint)
  const doc = validateHistory(
    sessionDocument.parse({
      kind: 'everlight.cli-session',
      version: 1,
      id,
      generation,
      ...(clock && { clock }),
      checkpoint,
      ...(start && { start }),
      ...(candidate.domain && { domain: candidate.domain }),
      ...log.finish(action, run, {
        command: candidate.receipt?.command,
        value: candidate.argument,
        count: candidate.delivery?.items.length,
      }),
    }),
  )
  const storage = documents(env)
  const content = serializeJSON(doc) + '\n'
  const reopened = validateHistory(sessionDocument.parse(JSON.parse(content)))
  const result = attached(reopened, (restored) =>
    (candidate.delivery ? batched : publication).parse({
      ...status(restored, reopened, storage.revision(content)),
      baseRevision,
      applied: !dryRun,
      ...(edit && { edit }),
      ...(candidate.delivery && { delivery: candidate.delivery }),
      ...(candidate.receipt && { receipt: candidate.receipt }),
      ...(candidate.decision && { decision: candidate.decision }),
    }),
  )
  checkCancelled(env.signal)
  await publishDocument(storage, sessionFile(id), baseRevision, content, !dryRun)
  return result
}
type Transform = (draft: {
  run: Simulation
  accept: ReturnType<typeof acceptance>
  doc: Session
  sessionSource: Diagnose
  domain?: DomainPlan
  log: ReturnType<typeof journal>
}) => Pick<Candidate, 'edit' | 'changes' | 'receipt' | 'decision' | 'argument' | 'delivery'> | void
// Runtime events and elapsed time never change launch inputs. An edit can
// change the linked game, and a compatible rollback can replace the replay
// or seed. Preserve the original only for branches that need it.
function restartInputs(previous: Session | undefined, action: Action, next: Session['checkpoint']) {
  if (!previous || action === 'restarted') return
  if (action !== 'edited' && action !== 'rolled-back') return previous.start
  const { game, seed, inputs } = previous.start ?? previous.checkpoint
  if (
    seed === next.seed &&
    serializeJSON(game) === serializeJSON(next.game) &&
    serializeJSON(inputs) === serializeJSON(next.inputs)
  )
    return
  return { game, seed, inputs }
}

async function transition(
  { env, command }: Call,
  action: Action,
  dryRun: boolean | undefined,
  prepare: () => Promise<Transform>,
) {
  const id = command.context.session ?? command.resource.id!
  const { value, revision, diagnose } = await readSession(env, id)
  expectRevision(command.context.expectedRevision, revision, !dryRun)
  const change = await prepare()
  checkCancelled(env.signal)
  const restart = action === 'restarted' ? (value.start ?? value.checkpoint) : undefined
  const domain = sessionDomain(value, restart?.game)
  const generation = value.generation + 1,
    log = journal(generation, value, domain)
  const run = restart
    ? (domain?.game ?? compileGame(restart.game)).prepare({
        ...log.observers,
        seed: restart.seed,
        inputs: restart.inputs,
      })
    : domain
      ? domain.game.restore(value.checkpoint, log.observers)
      : restoreGame(value.checkpoint, log.observers)
  try {
    const report = change({
      run,
      accept: acceptance(run, log),
      doc: value,
      sessionSource: diagnose,
      domain,
      log,
    })
    // An empty group is the identity. Do not mint a generation or event.
    if (report?.delivery?.items.length === 0)
      return batched.parse({
        ...status(run, value, revision),
        baseRevision: revision,
        applied: false,
        delivery: report.delivery,
      })
    return await publish(env, {
      id,
      run,
      generation,
      log,
      clock: value.clock,
      previous: value,
      action,
      baseRevision: revision,
      dryRun,
      domain: value.domain,
      ...report,
    })
  } finally {
    run.dispose()
  }
}

const session: Resource = {
  kind: 'session',
  identifiers: ({ env }) => sessionIds(env),
  aliases: ['sessions'],
  identifier: name,
  summary: 'A named project-local game checkpoint with retained observations',
  operations: [
    operation({
      ...readFile,
      verb: 'get',
      summary: 'List project-local session IDs',
      args: z.strictObject({}),
      result: z.strictObject({ sessions: z.array(name) }),
      run: async ({ env }) => ({ sessions: await sessionIds(env) }),
    }),
    operation({
      ...runFile,
      verb: 'inspect',
      id: 'required',
      summary: 'Reopen a committed session without advancing time',
      args: z.strictObject({}),
      result: statusSchema,
      run: ({ command, env }) => inspectSession(env, command.resource.id!, status),
    }),
    operation({
      ...control,
      revision: false,
      verb: 'import',
      id: 'required',
      summary: 'Restore a snapshot or portable save as a session with a fresh event history',
      args: z.strictObject({ ...source, dryRun }),
      result: publication,
      async run({ env, command }, args) {
        const log = journal(1)
        const run = (await readSource(env, args)).interpret((value) => {
          const snapshot =
            value && typeof value === 'object' && 'kind' in value && value.kind === 'everlight.save'
              ? readSave(value).snapshot
              : value
          return restoreGame(snapshot, log.observers)
        })
        try {
          return await publish(env, {
            id: command.resource.id!,
            run,
            log,
            generation: 1,
            action: 'imported',
            baseRevision: null,
            dryRun: args.dryRun,
          })
        } finally {
          run.dispose()
        }
      },
    }),
    operation({
      ...control,
      revision: false,
      verb: 'create',
      id: 'required',
      summary: 'Create a checkpoint at zero, an explicit time or an exact tick',
      args: z
        .strictObject({
          ...play,
          dryRun,
          tick: tick.optional(),
          at: text.describe('Initial elapsed or calendar time, default 0s').optional(),
        })
        .omit({ trace: true }),
      conditions: [atOrTick],
      result: publication,
      async run({ env, command }, args) {
        const id = command.resource.id!
        const { tick, ...inputs } = args
        const data = await program(env, { ...inputs, at: args.at ?? '0s' })
        const domain = data.kind === 'domain' ? data.domain : undefined
        const log = journal(1, undefined, domain)
        const run = prepare(data, log.observers)
        try {
          located(data.diagnose, () => {
            const accept = acceptance(run, log)
            accept(advance(run, data.at, tick))
          })
          return await publish(env, {
            id,
            run,
            log,
            generation: 1,
            clock: data.clock?.ir,
            domain: domain && domainSchema.omit({ game: true }).strip().parse(domain.ir),
            action: 'created',
            baseRevision: null,
            dryRun: args.dryRun,
          })
        } finally {
          run.dispose()
        }
      },
    }),
    operation({
      ...control,
      verb: 'step',
      id: 'required',
      summary: 'Advance to an absolute elapsed time, clock instant or exact tick',
      args: z.strictObject({ at: text.optional(), tick: tick.optional(), dryRun }),
      conditions: [{ ...atOrTick, otherwise: { require: ['at'] } }],
      result: publication,
      run: (call, args) =>
        transition(call, 'stepped', args.dryRun, async () => ({ run, accept, doc }) => {
          if (args.tick !== undefined) accept(run.tryAdvanceToTick(args.tick))
          else accept(run.tryAdvanceTo(elapsed(args.at!, doc.clock && compileClock(doc.clock))))
        }),
    }),
    operation({
      ...control,
      verb: 'restart',
      id: 'required',
      summary: 'Start the original session model, seed and scheduled inputs again at tick zero',
      args: z.strictObject({ dryRun }),
      result: publication,
      run: (call, args) =>
        transition(call, 'restarted', args.dryRun, async () => ({ run, accept }) => {
          accept(run.tryAdvanceToTick(0))
        }),
    }),
    operation({
      ...control,
      verb: 'rollback',
      id: 'required',
      summary: 'Restore a compatible snapshot without rewinding the event cursor',
      args: z.strictObject({ ...source, dryRun }),
      result: publication,
      run: (call, args) =>
        transition(call, 'rolled-back', args.dryRun, async () => {
          const checkpoint = await readSource(call.env, args)
          return ({ run, accept }) => {
            checkpoint.interpret((value) => accept(run.rollback(value)))
          }
        }),
    }),
  ],
}
const event: Resource = {
  kind: 'event',
  aliases: ['events'],
  identifier: replaySchema.element.shape.event,
  summary: 'Discover game input events, send to a named session or watch committed observations',
  schemas: eventSchemas,
  identifiers: eventIdentifiers,
  operations: [
    ...eventDiscovery,
    watchEvents,
    operation({
      ...control,
      verb: 'send',
      session: 'required',
      id: 'required',
      summary: 'Send an input to a session or one entity',
      args: z.strictObject({
        entity: replaySchema.element.shape.entity,
        value: replaySchema.element.shape.value,
        dryRun,
      }),
      result: publication,
      run: (call, args) =>
        transition(call, 'sent', args.dryRun, async () => ({ run, accept }) => {
          accept(run.trySend(call.command.resource.id!, args.value, args.entity))
        }),
    }),
  ],
}
export const sendBatch = operation({
  ...control,
  verb: 'send',
  session: 'required',
  summary: 'Send all messages to one session and publish one revision only if they all succeed',
  args: z.strictObject({ ...source, dryRun, onError }),
  result: batched,
  run: (call, args) =>
    transition(call, 'batched', args.dryRun, async () => {
      const doc = await readSource(call.env, args)
      const value = doc.interpret(eventBatchSchema.parse)
      return ({ run, accept, log }) => {
        const { delivery } = deliver(
          run,
          { value, diagnose: doc.diagnose },
          { signal: call.env.signal, onError: args.onError },
          {
            accept,
            details: () => {
              const { outputs: _, ...diagnostics } = log.pending()
              return { applied: false, replayCursor: run.replayCursor, ...diagnostics }
            },
          },
        )
        return { delivery }
      }
    }),
})

const changes: Resource = {
  kind: 'change',
  aliases: ['changes'],
  summary: 'Atomic structural edits, stored data and event batches',
  operations: [
    ...changeRecipes,
    ...(['plan', 'apply'] as const).map((verb) =>
      operation({
        ...control,
        verb,
        session: 'required',
        effect: verb === 'plan' ? 'preview' : 'edit',
        previewPermissions: verb === 'plan' ? undefined : control.previewPermissions,
        permissions: verb === 'plan' ? control.previewPermissions : [...control.permissions, 'edit'],
        summary:
          verb === 'plan'
            ? 'Preview an ECS edit'
            : 'Apply a validated batch to an explicit session revision',
        args: z.strictObject({ ...source, ...(verb === 'apply' && { dryRun }) }),
        result: publication,
        run: (call, args) =>
          transition(call, 'edited', verb === 'plan' || args.dryRun === true, async () => {
            const input = await readSource(call.env, args)
            const batch = input.interpret(changeSchema.parse)
            return ({ run, accept, doc, sessionSource }) =>
              located(changeOrigins(input.diagnose, sessionSource, doc, batch), () => ({
                edit: accept(run.edit(batch)),
                changes: batch,
              }))
          }),
      }),
    ),
  ],
}
const action: Resource = {
  kind: 'action',
  aliases: ['actions'],
  identifier: replaySchema.element.shape.event,
  summary: 'A command declared by a domain or published to a peer',
  identifiers: visibleActions,
  schemas: { 'action-receipt': receipt },
  operations: [
    validateActions,
    simulateAction,
    ...actionDiscovery,
    operation({
      ...control,
      verb: 'run',
      session: 'required',
      id: 'required',
      summary: 'Dispatch one domain command without opening presentation devices',
      args: z.strictObject({ dryRun, value: argument }),
      result: publication,
      run: (call, args) =>
        transition(call, 'acted', args.dryRun, async () => ({ run, accept, domain }) => {
          if (!domain) reject('session.domain', ['context', 'session'], '도메인 세션이 필요합니다.')
          return {
            receipt: accept(domain.connect(run).act(call.command.resource.id!, args.value)),
            argument: args.value,
          }
        }),
    }),
  ],
}
const behavior = behaviorResource(
  operation({
    ...control,
    verb: 'run',
    session: 'required',
    summary: 'Choose one domain action at the current session time and publish the outcome',
    args: z.strictObject({ ...source, dryRun }),
    result: publication.extend({ decision: behaviorDecision }),
    run: (call, args) =>
      transition(call, 'decided', args.dryRun, async () => {
        const input = await readSource(call.env, args)
        return ({ run, accept, domain }) => {
          if (!domain) reject('session.domain', ['context', 'session'], '도메인 세션이 필요합니다.')
          const plan = input.interpret((value) => compileBehavior(value, domain))
          return { decision: accept(plan.connect(run).step()) }
        }
      }),
  }),
)
export const sessionResources = [session, event, changes, action, behavior]
