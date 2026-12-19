import { z } from 'zod'
import { compileGame, gameSchema, snapshotSchema, type GamePlan, type Simulation } from './core.js'
import {
  assertSessionSource,
  inspectSession,
  projectSnapshot,
  readSession,
  reference,
} from './checkpoints.js'
import { readSource } from './input.js'
import { sessionRef } from './journal.js'
import { locationSchema } from './locations.js'
import { entityId, play, programSource, simulate, type Playback } from './program.js'
import { reject, unwrap } from './protocol.js'
import { operation, type Call, type Resource } from './registry.js'

const types = z.enum(['at', 'every', 'frequency'])
const kinds: ReadonlySet<string> = new Set(types.options)
const trigger = gameSchema.shape.entities.element.shape.rules.element.shape.trigger
const position = snapshotSchema.shape.timers.element
const timer = position.extend({
  entity: entityId,
  path: locationSchema.shape.path,
  trigger: z.intersection(trigger, z.looseObject({ kind: types })),
})
const reading = { tick: snapshotSchema.shape.tick, session: sessionRef.optional() }
const args = z.strictObject(play).omit({ trace: true })

function timed(graph: GamePlan['graph']) {
  return graph.rules.filter(({ trigger }) => kinds.has(trigger.kind))
}

// Positions, including a late activation's origin, are owned by the scheduler.
// Snapshot rows are sorted by key. Iterate the graph first so equal deadlines
// retain declaration order. Wait resumptions and replay cues are not timers.
function current(run: Simulation) {
  const { tick, timers } = unwrap(run.trySnapshot())
  const active = new Map(timers.map((row) => [row.rule, row]))
  const rows = timed(run.graph).map(({ id: rule, entity, path, trigger }) => ({
    rule,
    entity,
    path,
    trigger,
    ...(active.get(rule) ?? { due: null }),
  }))
  return { tick, rows, entities: run.ir.entities }
}

function snapshot(raw: unknown) {
  return !!raw && typeof raw === 'object' && 'kind' in raw && raw.kind === 'everlight.snapshot'
}
async function sample<T extends object>(
  { env, command }: Call,
  options: Playback,
  read: (state: ReturnType<typeof current>) => T,
) {
  assertSessionSource(command)
  if (command.context.session)
    return inspectSession(env, command.context.session, (run, doc, revision) => ({
      ...read(current(run)),
      session: reference(doc, revision),
    }))
  const input = await readSource(env, options)
  const project = (run: Simulation) => ({ timers: read(current(run)) })
  if (snapshot(input.value)) {
    for (const key of ['plugins', 'data', 'replay', 'seed', 'clock'] as const)
      if (options[key] !== undefined)
        reject('input.conflict', ['arguments', key], '스냅샷에 저장된 실행 정보를 사용하세요.')
    return projectSnapshot(input.value, options, input.diagnose, project).timers
  }
  const data = await programSource(env, options, input)
  return simulate(data, false, project).timers
}

export const timers: Resource = {
  kind: 'timer',
  aliases: ['timers'],
  summary: 'Scheduled game rules and their next due ticks in microseconds',
  async identifiers({ env, session, file, data, plugins }) {
    if (session) {
      const saved = await readSession(env, session)
      return timed(compileGame(saved.value.checkpoint.game).graph).map((r) => r.id)
    }
    if (!file) return []
    const input = await readSource(env, { file })
    if (snapshot(input.value))
      return projectSnapshot(input.value, {}, input.diagnose, (run) => ({
        ids: timed(run.graph).map((r) => r.id),
      })).ids
    return timed((await programSource(env, { file, data, plugins }, input)).plan.graph).map((r) => r.id)
  },
  operations: [
    operation({
      verb: 'get',
      session: 'optional',
      effect: 'read',
      permissions: ['read', 'filesystem', 'execute'],
      summary: 'List pending timers by deadline in microseconds, retaining declaration order for ties',
      args: args.extend({
        entity: entityId.optional(),
        offset: z.int().nonnegative().describe('Skip this many pending timers').optional(),
        limit: z.int().min(1).max(10000).describe('Maximum rows to return (default 100)').optional(),
      }),
      result: z.strictObject({ ...reading, matched: z.int().nonnegative(), items: z.array(timer) }),
      async run(call, options) {
        return sample(call, options, ({ tick, rows, entities }) => {
          if (options.entity && !entities.some((row) => row.id === options.entity))
            reject('entity.missing', ['arguments', 'entity'], '게임에 이 엔티티가 없습니다.', {
              id: options.entity,
            })
          const pending = rows
            .filter((row) => row.due !== null)
            .filter((row) => !options.entity || options.entity === row.entity)
            .sort((a, b) => a.due - b.due)
          const start = options.offset ?? 0
          return {
            tick,
            matched: pending.length,
            items: pending.slice(start, start + (options.limit ?? 100)),
          }
        })
      },
    }),
    operation({
      verb: 'inspect',
      id: 'required',
      session: 'optional',
      effect: 'read',
      permissions: ['read', 'filesystem', 'execute'],
      summary: 'Inspect one timer by rule ID, including an elapsed one-shot with no next deadline',
      args,
      result: timer.extend({ ...reading, due: position.shape.due.nullable() }),
      async run(call, options) {
        return sample(call, options, ({ tick, rows }) => {
          const id = call.command.resource.id!
          const row = rows.find((row) => row.rule === id)
          if (!row)
            reject('timer.missing', ['resource', 'id'], '시간으로 실행하는 규칙이 없습니다.', { id })
          return { tick, ...row }
        })
      },
    }),
  ],
}
