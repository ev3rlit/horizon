import { z } from 'zod'
import {
  changeSchema,
  compileClock,
  replaySchema,
  restoreGame,
  seconds,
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
  sessionIds,
  validateHistory,
  type Session,
} from './checkpoints.js'
import { readFile, runFile, state } from './declarations.js'
import { documents, expectRevision } from './documents.js'
import { readDocument, source } from './input.js'
import { watchEvents } from './watch.js'
import { journal, sessionRef, type Action } from './journal.js'
import { elapsed, play, program } from './program.js'
import { checkCancelled, name, ObservedFailure, text, type Environment } from './protocol.js'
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
  state,
  worldTime: z.string().optional(),
})
const publication = statusSchema.extend({
  baseRevision: z.string().nullable(),
  applied: z.boolean(),
  edit: editReport.optional(),
})
function status(run: Simulation, doc: Session, revision: string) {
  return {
    ...reference(doc, revision),
    state: run.inspect(),
    ...(doc.clock && { worldTime: compileClock(doc.clock).timeAt(seconds(run.time)).toJSON() }),
  }
}
function accepted<T>(run: Simulation, result: Result<T>) {
  if (!result.ok) throw new ObservedFailure(result.error, { applied: false, state: run.inspect() })
  return result.value
}

type Candidate = {
  id: string
  run: Simulation
  log: ReturnType<typeof journal>
  generation: number
  clock?: Session['clock']
  action: Action
  baseRevision: string | null
  dryRun?: boolean
  edit?: z.output<typeof editReport>
}
/** Seal and reopen the candidate before exposing the new state. Never publish on
 * an engine failure, a stale base, a cancelled command or a failed round-trip. */
async function publish(env: Environment, candidate: Candidate) {
  const { id, run, generation, clock, action, baseRevision, dryRun, log, edit } = candidate
  checkCancelled(env.signal)
  const doc = validateHistory(
    sessionDocument.parse({
      kind: 'everlight.cli-session',
      version: 1,
      id,
      generation,
      ...(clock && { clock }),
      checkpoint: run.snapshot(),
      ...log.finish(action, run.time),
    }),
  )
  const storage = documents(env)
  const content = JSON.stringify(doc) + '\n'
  const result = attached(doc, (restored) =>
    publication.parse({
      ...status(restored, doc, storage.revision(content)),
      baseRevision,
      applied: !dryRun,
      ...(edit && { edit }),
    }),
  )
  checkCancelled(env.signal)
  if (!dryRun) await storage.commit(sessionFile(id), baseRevision, content)
  return result
}
type Transform = (run: Simulation, doc: Session) => z.output<typeof editReport> | void
async function transition(
  { env, command }: Call,
  action: Action,
  dryRun: boolean | undefined,
  prepare: () => Promise<Transform>,
) {
  const id = command.context.session ?? command.resource.id!
  const { value, revision } = await readSession(env, id)
  expectRevision(command.context.expectedRevision, revision, !dryRun)
  const change = await prepare()
  checkCancelled(env.signal)
  const generation = value.generation + 1,
    log = journal(generation, value)
  const run = restoreGame(value.checkpoint, log.observers)
  try {
    const edit = change(run, value)
    return await publish(env, {
      id,
      run,
      generation,
      log,
      clock: value.clock,
      action,
      baseRevision: revision,
      dryRun,
      ...(edit && { edit }),
    })
  } finally {
    run.dispose()
  }
}

const session: Resource = {
  kind: 'session',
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
      verb: 'create',
      id: 'required',
      effect: 'control',
      permissions: control.permissions,
      summary: 'Create a checkpoint from a game or scenario at time zero or --at',
      args: z
        .strictObject({
          ...play,
          at: text.describe('Initial elapsed or calendar time, default 0s').optional(),
        })
        .omit({ trace: true }),
      result: publication,
      async run({ env, command }, args) {
        const id = command.resource.id!
        const data = await program(env, { ...args, at: args.at ?? '0s' })
        const log = journal(1)
        const run = data.plan.prepare({ seed: data.seed, inputs: data.inputs, ...log.observers })
        try {
          accepted(run, run.tryAdvanceTo(data.at))
          return await publish(env, {
            id,
            run,
            log,
            generation: 1,
            clock: data.clock?.ir,
            action: 'created',
            baseRevision: null,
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
      summary: 'Advance to an absolute elapsed time or clock instant',
      args: z.strictObject({ at: text, dryRun }),
      result: publication,
      run: (call, args) =>
        transition(call, 'stepped', args.dryRun, async () => (run, doc) => {
          const at = elapsed(args.at, doc.clock && compileClock(doc.clock))
          accepted(run, run.tryAdvanceTo(at))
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
          const checkpoint = await readDocument(call.env, args)
          return (run) => {
            accepted(run, run.rollback(checkpoint))
          }
        }),
    }),
  ],
}
const event: Resource = {
  kind: 'event',
  aliases: ['events'],
  identifier: replaySchema.element.shape.event,
  summary: 'Inputs and committed observations for a named session',
  operations: [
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
        transition(call, 'sent', args.dryRun, async () => (run) => {
          accepted(run, run.trySend(call.command.resource.id!, args.value, args.entity))
        }),
    }),
  ],
}
const changes: Resource = {
  kind: 'change',
  aliases: ['changes'],
  summary: 'An atomic batch of ECS structural changes',
  operations: (['plan', 'apply'] as const).map((verb) =>
    operation({
      ...control,
      verb,
      session: 'required',
      effect: verb === 'plan' ? 'preview' : 'edit',
      permissions: verb === 'plan' ? control.previewPermissions : [...control.permissions, 'edit'],
      summary:
        verb === 'plan'
          ? 'Preview an ECS edit'
          : 'Apply a validated batch to an explicit session revision',
      args: z.strictObject({ ...source, ...(verb === 'apply' && { dryRun }) }),
      result: publication,
      run: (call, args) =>
        transition(call, 'edited', verb === 'plan' || args.dryRun === true, async () => {
          const batch = changeSchema.parse(await readDocument(call.env, args))
          return (run) => accepted(run, run.edit(batch))
        }),
    }),
  ),
}
export const sessionResources = [session, event, changes]
