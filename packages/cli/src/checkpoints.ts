import { z } from 'zod'
import {
  clockSchema,
  compileClock,
  compileDomain,
  domainSchema,
  EngineFault,
  restoreGame,
  snapshotSchema,
  type Simulation,
  type DomainPlan,
} from './core.js'
import { document } from './documents.js'
import { located, type Diagnose } from './input.js'
import { capacity, entry, position } from './journal.js'
import { name, ObservedFailure, reject, type Command, type Environment } from './protocol.js'
import { play, elapsed, observe } from './program.js'

export function resume(snapshot: unknown, args: { at?: string; trace?: boolean }, diagnose?: Diagnose) {
  const at = args.at === undefined ? undefined : elapsed(args.at)
  function playSaved() {
    const events = observe(args.trace, undefined, diagnose)
    const run = restoreGame(snapshot, events.observers)
    try {
      if (at !== undefined) {
        const result = run.tryAdvanceTo(at)
        if (!result.ok)
          throw new ObservedFailure(result.error, {
            state: run.inspect(),
            replayCursor: run.replayCursor,
            ...events.report(),
          })
      }
      return { state: run.inspect(), ...events.report() }
    } finally {
      run.dispose()
    }
  }
  return diagnose ? located(diagnose, playSaved) : playSaved()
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
    Object.keys(play).some((key) => key !== 'trace' && command.arguments[key] !== undefined)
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
    const saved = await document(env, file, (raw) => validateHistory(sessionDocument.parse(raw)))
    if (saved.value.id !== id)
      reject('session.identity', ['context', 'session'], '세션 문서의 ID가 일치하지 않습니다.', { id })
    return saved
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
export function sessionDomain(doc: Session) {
  if (doc.domain) return compileDomain({ ...doc.domain, game: doc.checkpoint.game })
}
export function attached<T>(doc: Session, project: (run: Simulation, domain?: DomainPlan) => T) {
  if (doc.clock) compileClock(doc.clock)
  const domain = sessionDomain(doc)
  const run = domain ? domain.game.restore(doc.checkpoint) : restoreGame(doc.checkpoint)
  try {
    return project(run, domain)
  } finally {
    run.dispose()
  }
}
export async function inspectSession<T>(
  env: Environment,
  id: string,
  project: (run: Simulation, doc: Session, revision: string, domain?: DomainPlan) => T,
) {
  const { value, revision } = await readSession(env, id)
  return attached(value, (run, domain) => project(run, value, revision, domain))
}
