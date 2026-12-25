/**
 * Run host work such as network requests with timeout, retry, backoff and cleanup.
 * @module
 */
import { z } from 'zod'
import { type Seconds, timeUnit } from './composition/schema.js'
import { checkTree, freeze } from './declarations.js'
import { asIssue, causedBy, err, errorCode, issue, type EngineIssue, type Result } from './result.js'

const positive = timeUnit.refine(
  (value) => value >= 0.001,
  'The host clock requires at least a millisecond',
)
const policy = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('timeout'), duration: positive }),
  z.strictObject({
    kind: z.literal('retry'),
    attempts: z.int().min(2).max(32),
    codes: z.array(errorCode).min(1).max(32),
  }),
  z.strictObject({ kind: z.literal('backoff'), delay: positive, factor: z.number().min(1).max(10) }),
  z.strictObject({
    kind: z.literal('request'),
    id: z.string().regex(/^[a-zA-Z0-9][.a-zA-Z0-9_-]{0,127}$/),
  }),
])
type Policy = z.infer<typeof policy>
export const taskSchema = z
  .strictObject({
    version: z.literal(1),
    kind: z.literal('task'),
    id: errorCode,
    policies: z.array(policy).max(4),
  })
  .superRefine(({ policies }, ctx) => {
    const kinds = new Set<string>()
    for (const [i, p] of policies.entries()) {
      if (kinds.has(p.kind))
        ctx.addIssue({ code: 'custom', path: ['policies', i], message: '중복된 정책입니다.' })
      kinds.add(p.kind)
    }
    if ((kinds.has('retry') && !kinds.has('timeout')) || (kinds.has('backoff') && !kinds.has('retry')))
      ctx.addIssue({
        code: 'custom',
        path: ['policies'],
        message: '재시도는 기한이 필요하고 지연 정책은 재시도가 필요합니다.',
      })
  })
export type TaskSpec = z.infer<typeof taskSchema>
export const timeout = (duration: Seconds): Policy => ({ kind: 'timeout', duration })
export const retry = (attempts: number, ...codes: string[]): Policy => ({
  kind: 'retry',
  attempts,
  codes,
})
export const backoff = (delay: Seconds, factor = 2): Policy => ({ kind: 'backoff', delay, factor })
export const request = (id: string): Policy => ({ kind: 'request', id })
export const task = (id: string, ...policies: Policy[]) =>
  freeze(taskSchema.parse({ kind: 'task', version: 1, id, policies }))

type MaybePromise<T> = T | Promise<T>
type Cleanup = () => MaybePromise<void>
export type TaskContext = Readonly<{
  signal: AbortSignal
  id: string
  attempt: number
  requestId?: string
  defer: (release: Cleanup) => void
}>
export type TaskBody<T> = (context: TaskContext) => MaybePromise<Result<T>>
export type TaskOptions = { signal?: AbortSignal; onLateError?: (error: EngineIssue) => void }
export type TaskBinding<T> = {
  mode: 'read' | 'write' | 'idempotentWrite'
  run: TaskBody<T>
}
export function using<R, T>(
  acquire: (ctx: TaskContext) => MaybePromise<R>,
  use: (resource: R, ctx: TaskContext) => MaybePromise<Result<T>>,
  release: (resource: R) => MaybePromise<void>,
): TaskBody<T> {
  return async (ctx) => {
    const resource = await acquire(ctx)
    ctx.defer(() => release(resource))
    ctx.signal.throwIfAborted()
    return use(resource, ctx)
  }
}
export const finalize =
  <T>(run: TaskBody<T>, release: Cleanup): TaskBody<T> =>
  (ctx) => {
    ctx.defer(release)
    return run(ctx)
  }

function delay(signal: AbortSignal, ms: number) {
  return new Promise<void>((resolve) => {
    const timer = setTimeout(finish, ms)
    function finish() {
      signal.removeEventListener('abort', finish)
      clearTimeout(timer)
      resolve()
    }
    signal.addEventListener('abort', finish, { once: true })
    if (signal.aborted) finish()
  })
}

/** An attempt owns its finalizers. Acquisition can finish after cancellation.
 * In that case close the resource immediately without entering the body. */
async function invoke<T>(
  run: TaskBody<T>,
  context: Omit<TaskContext, 'defer'>,
  options: TaskOptions,
): Promise<Result<T>> {
  const releases: Cleanup[] = []
  let closed = false
  const { signal } = context
  function defer(release: Cleanup) {
    if (!closed) releases.push(release)
    else
      void Promise.resolve()
        .then(release)
        .catch((error) => {
          try {
            options.onLateError?.(asIssue(error, 'effect', 'task.release'))
          } catch {
            /* the original task already settled */
          }
        })
  }
  const ctx = Object.freeze({ ...context, defer })
  let abort!: () => void
  const cancel = new Promise<Result<T>>((resolve) => {
    abort = () => resolve(err(signal.reason))
    signal.addEventListener('abort', abort, { once: true })
  })
  let result: Result<T>
  try {
    result = await Promise.race([cancel, run(ctx)])
    if (!result.ok) result = err(result.error)
  } catch (error) {
    result = err(asIssue(error, 'effect', 'task.failed'))
  } finally {
    signal.removeEventListener('abort', abort)
    closed = true
  }
  if (signal.aborted) result = err(signal.reason)
  for (let i = releases.length - 1; i >= 0; i--) {
    try {
      await releases[i]()
    } catch (error) {
      const failure = issue('task.release', {
        phase: 'effect',
        context: { task: ctx.id, attempt: ctx.attempt },
        message: asIssue(error, 'effect').message ?? '자원을 해제하지 못했습니다.',
      })
      result = err(result.ok ? failure : causedBy(failure, result.error))
    }
  }
  return result
}

/** The host, not an untrusted task document, declares whether the operation
 * has an idempotent receiver. One deadline includes backoff and every retry. */
export async function runTask<T>(
  input: unknown,
  binding: TaskBinding<T>,
  options: TaskOptions = {},
): Promise<Result<T>> {
  const controller = new AbortController()
  const { signal } = controller
  const cancel = () => controller.abort(issue('task.cancelled', { phase: 'effect', kind: 'cancelled' }))
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    checkTree(input)
    const { id, policies } = taskSchema.parse(input)
    const key = policies.find((p) => p.kind === 'request')?.id
    const attempts = policies.find((p) => p.kind === 'retry')
    const spacing = policies.find((p) => p.kind === 'backoff')
    const deadline = policies.find((p) => p.kind === 'timeout')
    if (binding.mode === 'idempotentWrite' && !key)
      return err(issue('task.requestRequired', { phase: 'validation', path: ['policies'] }))
    if (attempts && binding.mode !== 'read' && binding.mode !== 'idempotentWrite')
      return err(
        issue('task.unsafeRetry', {
          phase: 'validation',
          path: ['policies', policies.indexOf(attempts)],
        }),
      )
    if (options.signal?.aborted) cancel()
    else options.signal?.addEventListener('abort', cancel, { once: true })
    if (deadline)
      timer = setTimeout(
        () => controller.abort(issue('task.timeout', { phase: 'effect', context: { task: id } })),
        Math.ceil(deadline.duration * 1000),
      )
    for (let n = 1; !signal.aborted; n++) {
      const result = await invoke(
        binding.run,
        { signal, id, attempt: n, ...(key && { requestId: key }) },
        options,
      )
      if (!result.ok && result.error.code === 'task.release') return result
      if (signal.aborted) break
      if (
        result.ok ||
        !attempts ||
        n >= attempts.attempts ||
        result.error.kind !== 'failure' ||
        !attempts.codes.includes(result.error.code)
      )
        return result
      if (spacing)
        await delay(
          signal,
          Math.min(86400e3, Math.ceil(spacing.delay * 1000 * spacing.factor ** (n - 1))),
        )
    }
    return err(signal.reason)
  } catch (error) {
    return err(asIssue(error, 'validation', 'task.invalid'))
  } finally {
    clearTimeout(timer)
    options.signal?.removeEventListener('abort', cancel)
  }
}
