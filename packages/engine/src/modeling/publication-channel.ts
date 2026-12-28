import { pool, type ResourceLease, type Slot } from '../context/resources.js'
import { freeze } from '../declarations.js'
import type { Scope } from '../execution/types.js'
import {
  asIssue,
  attempt,
  EngineFault,
  err,
  issue,
  ok,
  type EngineIssue,
  type Result,
} from '../result.js'
import { releaseOnce } from '../subscription.js'
import type { ModelArtifact } from './artifact.js'
import { modelEditingPlan } from './editing-plan.js'
import type { ModelDisplay, ModelFrame } from './publication.js'
import { checked, fail } from './source.js'

/** Every editor adapter submits the same author-clock work. Only Execution may call commit. */
export function scheduleModelJob<T>(
  scope: Scope,
  request: number,
  jobs: Set<() => void>,
  hooks: {
    commit(): Result<T>
    release?(): void
    cancel(): void
    closed(): boolean
  },
) {
  let result: Result<T> | undefined
  const drop = releaseOnce(hooks.release)
  const job = checked(
    modelEditingPlan().open({
      scope,
      sources: { edit: { scope, source: ['edit'] } },
      initial: {},
      authorize: () => ok({ source: scope.id }),
      prepare: () => ({ status: 'pending' }),
      commit() {
        result = hooks.commit()
        return result.ok
          ? { status: 'committed', warnings: [] }
          : { status: 'failed', retry: false, error: result.error }
      },
      discard: drop,
    }),
  )
  const stamp = { scope, source: ['edit'], clock: 'author', at: request, revision: request }
  const ticket = checked(
    job.advance({ scope, seq: 1, clock: 'author', through: request, cuts: {}, inputs: [stamp] }),
  ).pending[0]
  const cancel = () => {
    if (!jobs.delete(cancel)) return
    hooks.cancel()
    job.dispose()
    drop()
  }
  jobs.add(cancel)
  return Object.freeze({
    request,
    ticket,
    cancel,
    complete() {
      return attempt(() => {
        if (!jobs.delete(cancel))
          throw new EngineFault(issue(hooks.closed() ? 'execution.closed' : 'execution.staleCompletion'))
        try {
          const notice = checked(job.complete({ ticket, result: { status: 'ready', outputs: [] } }))
            .notices[0]
          if (!notice) fail('unpublished', [])
          if (notice.receipt.status === 'failed') throw new EngineFault(notice.receipt.error)
          if (!result) fail('unpublished', [])
          return checked(result)
        } finally {
          job.dispose()
          drop()
        }
      })
    },
  })
}

interface FrameTarget {
  view: string
  device: number
  tick?: number
  displayRevision: number
  quality?: 'preview' | 'detail'
  revision: number
  evaluation: number
  draft?: { drag: number; request: number }
  current(): boolean
  submit(signal: AbortSignal): Promise<ResourceLease<ModelArtifact> & { confirmed: Promise<number> }>
  accepts(artifact: ModelArtifact): boolean
}

/** A submitted frame and its selection table become visible together after backend confirmation. */
export function modelFrames(scope: Scope, closed: () => boolean, report: (error?: EngineIssue) => void) {
  let display: Slot<ModelDisplay> | undefined
  let pending: { controller: AbortController; view: string; device: number } | undefined
  let serial = 0
  const invalidated = new Map<string, number>()
  const submissions = new Map<string, (signal: AbortSignal) => Promise<ResourceLease<ModelDisplay>>>()
  const frames = pool<ModelDisplay>({
    async load(_, id, signal) {
      const submit = submissions.get(id)
      if (!submit) fail('staleDisplay', ['serial'])
      return submit(signal)
    },
  })
  function ensureOpen() {
    if (closed()) fail('closed', [])
  }
  return {
    read: () => display?.value,
    abort() {
      pending?.controller.abort()
    },
    dispose() {
      pending?.controller.abort()
      display?.release()
      display = undefined
    },
    async present(target: FrameTarget): Promise<Result<ModelFrame>> {
      const { view, device, tick, quality, displayRevision, evaluation, revision, draft } = target
      const shown = display?.value.frame
      // A different drag can legitimately start at the last committed evaluation.
      if (
        shown &&
        shown.view === view &&
        shown.device === device &&
        shown.evaluation === evaluation &&
        shown.tick === tick &&
        !draft &&
        ((quality === 'preview' && shown.quality === 'detail') ||
          (quality &&
            shown.quality &&
            quality !== shown.quality &&
            displayRevision === shown.displayRevision))
      )
        return err(issue('model.staleDisplay', { path: ['quality'] }))
      const id = ++serial
      const controller = new AbortController()
      const { signal } = controller
      const valid = () => !closed() && !signal.aborted && target.current() && id === serial
      const key = String(id)
      try {
        ensureOpen()
        if (
          !view ||
          !Number.isSafeInteger(device) ||
          device < 0 ||
          device <= (invalidated.get(view) ?? -1) ||
          !Number.isSafeInteger(displayRevision) ||
          displayRevision < 0 ||
          (tick !== undefined && (!Number.isSafeInteger(tick) || tick < 0))
        )
          fail('staleDisplay', ['view'])
        pending?.controller.abort()
        pending = { controller, view, device }
        submissions.set(key, async (inner) => {
          const lease = await target.submit(inner)
          try {
            const frame = await lease.confirmed
            if (
              !valid() ||
              !Number.isSafeInteger(frame) ||
              frame < 0 ||
              lease.value.revision !== displayRevision ||
              !target.accepts(lease.value)
            )
              fail('staleDisplay', ['frame'])
            const token = freeze({
              scope,
              view,
              device,
              ...(tick !== undefined && { tick }),
              serial: id,
              frame,
              displayRevision,
              ...(quality && { quality }),
              evaluation,
              revision,
              ...draft,
            })
            return {
              value: Object.freeze({ frame: token, artifact: lease.value }),
              release: () => lease.release(),
            }
          } catch (error) {
            lease.release()
            throw error
          }
        })
        const ready = await frames.acquire({ key: 'model' }, key, signal)
        if (!valid()) {
          ready.release()
          fail('staleDisplay', ['frame'])
        }
        const prior = display
        display = ready
        report()
        prior?.release()
        return ok(ready.value.frame)
      } catch (error) {
        const fault = asIssue(error, 'effect', 'model.presentation')
        const cause = fault.code === 'context.resource' ? (fault.cause ?? fault) : fault
        if (valid()) report(cause)
        return err(cause)
      } finally {
        if (pending?.controller === controller) pending = undefined
        submissions.delete(key)
      }
    },
    invalidate(view: string, device: number) {
      if (closed() || !Number.isSafeInteger(device) || device < 0) return
      invalidated.set(view, Math.max(device, invalidated.get(view) ?? -1))
      if (pending?.view === view && pending.device <= device) pending.controller.abort()
      if (display?.value.frame.view === view && display.value.frame.device <= device) {
        const retired = display
        display = undefined
        retired.release()
      }
    },
    retain() {
      return attempt(() => {
        ensureOpen()
        if (!display) fail('unpublished', [])
        return display.retain()
      })
    },
  }
}

/** Serialize writes, and give the writer a final guard for its own conditional replacement. */
export function modelWrites<T>() {
  let saving = false
  return async (
    source: T,
    guard: () => void,
    write: (source: T, guard: () => void) => Promise<string>,
    accept: (receipt: string) => void,
  ): Promise<Result<string>> => {
    if (saving) return err(issue('revision.busy'))
    saving = true
    try {
      guard()
      const receipt = await write(source, guard)
      accept(receipt)
      return ok(receipt)
    } catch (error) {
      return err(asIssue(error, 'effect', 'model.save'))
    } finally {
      saving = false
    }
  }
}
