import { z } from 'zod'
import {
  clockSchema,
  compileClock,
  compileDomain,
  domainSchema,
  EngineFault,
  compileGame,
  type GamePlan,
  snapshotSchema,
  type Simulation,
  type DomainPlan,
} from './core.js'
import { revisionedSource } from './documents.js'
import type { Call } from './registry.js'
import { located, readSource, type Diagnose } from './input.js'
import { capacity, entry, lastObservations, position } from './journal.js'
import { name, reject, type Command, type Environment } from './protocol.js'
import {
  exactPlay,
  elapsed,
  observe,
  projectRun,
  programSource,
  simulate,
  type PlaybackTime,
  type Playback,
  type Program,
} from './program.js'

export function resume(snapshot: unknown, args: PlaybackTime, diagnose?: Diagnose) {
  return projectSnapshot(snapshot, args, diagnose, () => (run) => ({ state: run.inspect() }))
}

// Relation observations belong to one linked graph. Even a second plan
// compiled from identical IR is a different graph to the engine.
type Projection<T> = (plan: GamePlan, program?: Program) => (run: Simulation) => T

export function projectSnapshot<T>(
  snapshot: unknown,
  args: PlaybackTime,
  diagnose: Diagnose | undefined,
  bind: Projection<T>,
  id?: string,
) {
  const at = args.at === undefined ? undefined : elapsed(args.at)
  const events = observe(args.trace, id, diagnose)
  const restore = () => {
    const saved = snapshotSchema.parse(snapshot)
    const plan = compileGame(saved.game)
    return { plan, run: plan.restore(saved, events.observers) }
  }
  const { plan, run } = diagnose ? located(diagnose, restore) : restore()
  return projectRun(run, { at, tick: args.tick }, events, () => bind(plan), diagnose)
}

export function isSnapshot(raw: unknown) {
  return !!raw && typeof raw === 'object' && 'kind' in raw && raw.kind === 'everlight.snapshot'
}

/** A checkpoint already owns the replay cursor, seed, linked game and clock
 * position. Restore it once. Only a fresh declaration may supply domain
 * metadata or authoring inputs. */
export async function projectSource<T>(
  env: Environment,
  args: Playback,
  bind: Projection<T>,
  id?: string,
) {
  const input = await readSource(env, args)
  if (isSnapshot(input.value)) {
    for (const key of ['plugins', 'data', 'replay', 'seed', 'clock'] as const)
      if (args[key] !== undefined)
        reject('input.conflict', ['arguments', key], '스냅샷에 저장된 실행 정보를 사용하세요.')
    return projectSnapshot(input.value, args, input.diagnose, bind, id)
  }
  const data = await programSource(env, args, input)
  return simulate(data, args, bind(data.plan, data), id)
}

export function inspectSubject<T extends object>(
  { env, command }: Call,
  options: Playback,
  entity: string,
  bind: Projection<T>,
) {
  assertSessionSource(command)
  if (command.context.session)
    return inspectSession(env, command.context.session, (run, doc, revision, _domain, plan) => ({
      ...bind(plan)(run),
      ...lastObservations(doc, entity, options.trace),
      session: reference(doc, revision),
    }))
  return projectSource(env, options, bind, entity)
}

/** Read a private projection at a requested time, or an unchanged saved
 * session at its current tick. Only the latter includes a revision. */
export async function inspectPlayback<T extends object>(
  { env, command }: Call,
  options: Playback,
  key: 'timers' | 'boosts',
  read: (run: Simulation) => T,
) {
  assertSessionSource(command)
  if (command.context.session)
    return inspectSession(env, command.context.session, (run, doc, revision) => ({
      ...read(run),
      session: reference(doc, revision),
    }))
  // Failed playback publishes the same named projection under observed.
  return (await projectSource(env, options, () => (run) => ({ [key]: read(run) })))[key]
}

const prefix = '.everlight.session.',
  suffix = '.json'
export const sessionFile = (id: string) => prefix + name.parse(id) + suffix
export const sessionDocument = z.strictObject({
  kind: z.literal('everlight.cli-session'),
  version: z.literal(1),
  id: name,
  generation: z.int().positive(),
  clock: clockSchema.optional(),
  checkpoint: snapshotSchema,
  // A restart needs only the original inputs, and only while they differ
  // from the checkpoint. No initial mutable state is kept here.
  start: snapshotSchema.pick({ game: true, seed: true, inputs: true }).optional(),
  domain: domainSchema.omit({ game: true }).optional(),
  latest: position,
  history: z.array(entry).min(1).max(capacity),
})
export type Session = z.output<typeof sessionDocument>
export function validateHistory(session: Session) {
  const { generation, history, latest } = session
  if (
    history.length !== Math.min(capacity, latest) ||
    history.at(-1)?.generation !== generation ||
    !history.at(-1)?.event.startsWith('session.') ||
    history.some(
      (item, i) =>
        item.sequence !== latest - history.length + i + 1 ||
        (i > 0 && item.generation < history[i - 1].generation),
    )
  )
    reject('session.history', ['history'], '세션의 이벤트 순서와 저장 위치가 일치하지 않습니다.')
  return session
}
export async function sessionIds(env: Environment) {
  if (!env.listFiles)
    reject('storage.unavailable', ['context', 'project'], '세션 목록을 제공하는 호스트가 필요합니다.')
  const files = await env.listFiles()
  return files
    .filter((f) => f.startsWith(prefix) && f.endsWith(suffix))
    .map((f) => f.slice(prefix.length, -suffix.length))
    .filter((id) => name.safeParse(id).success)
    .sort()
}
export function assertSessionSource(command: Command) {
  if (
    command.context.session &&
    Object.keys(exactPlay).some((key) => key !== 'trace' && command.arguments[key] !== undefined)
  )
    reject(
      'context.session',
      ['context', 'session'],
      '저장된 세션과 새 재생 입력을 함께 지정할 수 없습니다.',
    )
}
export async function readSession(env: Environment, id: string) {
  const file = sessionFile(id)
  try {
    const input = await revisionedSource(env, file)
    const value = input.interpret((raw) => validateHistory(sessionDocument.parse(raw)))
    if (value.id !== id)
      reject('session.identity', ['context', 'session'], '세션 문서의 ID가 일치하지 않습니다.', { id })
    return { file, value, revision: input.revision, diagnose: input.diagnose }
  } catch (error) {
    if (error instanceof EngineFault && error.data.code === 'input.read')
      reject(
        'session.unavailable',
        ['context', 'session'],
        '요청한 세션을 열 수 없습니다.',
        { id },
        error.data,
      )
    throw error
  }
}
export function reference({ id, generation, latest }: Session, revision: string) {
  return { id, generation, latest, revision }
}
export function sessionDomain(doc: Session, game = doc.checkpoint.game) {
  if (doc.domain) return compileDomain({ ...doc.domain, game })
}
export function attached<T>(
  doc: Session,
  project: (run: Simulation, domain: DomainPlan | undefined, plan: GamePlan) => T,
) {
  if (doc.clock) compileClock(doc.clock)
  const domain = sessionDomain(doc)
  const plan = domain?.game ?? compileGame(doc.checkpoint.game)
  const run = plan.restore(doc.checkpoint)
  try {
    return project(run, domain, plan)
  } finally {
    run.dispose()
  }
}
export async function inspectSession<T>(
  env: Environment,
  id: string,
  project: (
    run: Simulation,
    doc: Session,
    revision: string,
    domain: DomainPlan | undefined,
    plan: GamePlan,
  ) => T,
) {
  const { value, revision } = await readSession(env, id)
  return attached(value, (run, domain, plan) => project(run, value, revision, domain, plan))
}
