import {
  compileExecution,
  attempt,
  EngineFault,
  err,
  issue,
  ok,
  type Result,
  type Scope,
  type Stamp,
  type Ticket,
  type Report,
} from '../engine'
import { same } from '../ir/data'
import type { RenderWorld } from '../host'
import type { FrameInputs, WorldBinding } from './binding'
import {
  createDisplayGroup,
  type DisplayGroupReport,
  type DisplayGroupRequest,
  type GroupHooks,
} from './group'

/** A world snapshot and the revisions from which it was extracted, in producer microseconds. */
export type ExtractedScene = Readonly<{
  scope: Scope
  tick: number
  at: number
  world: RenderWorld
  revisions: Readonly<Record<string, number>>
}>

export type PresentedFrame = Readonly<{
  group: DisplayGroupReport
  execution: Report
  inputTick: number
  /** Producer stamp pinned for this request, including retries after a partial submission. */
  inputStamp: Stamp
  stamp: Stamp
  revisions?: ExtractedScene['revisions']
  committedThrough: number
}>
export type PresentationRequest = DisplayGroupRequest &
  Readonly<{
    world: RenderWorld
    committedThrough: number
    extracted?: ExtractedScene
    authorize?: () => boolean
  }>

/** Use one external frame request per display group. The simulation cutoff is supplied in
 * producer microseconds, never inferred from presentation time. */
export function openPresentation(
  scope: Scope,
  binding: Pick<WorldBinding<unknown>, 'pin'>,
  hooks?: GroupHooks,
) {
  return attempt(
    () => {
      const first = binding.pin()
      if (!first.ok) throw new EngineFault(first.error)
      const { clock, scope: owner, source } = first.value.stamp
      const compiled = compileExecution(
        {
          version: 1,
          sources: { bundle: { clock, contract: 'inputs' } },
          maps: { display: { from: clock, to: 'presentation' } },
          root: {
            kind: 'group',
            id: 'display',
            pause: 'independent',
            inputs: { bundle: { port: 'bundle' } },
            outputs: {},
            children: [
              {
                kind: 'unit',
                id: 'frame',
                work: 'draw',
                clock: 'presentation',
                when: { kind: 'request', channel: 'frame' },
                reads: { bundle: { mode: 'hold', from: { port: 'bundle' }, map: 'display' } },
              },
            ],
          },
        },
        {
          contracts: { inputs: 'value' },
          work: {
            draw: {
              executor: 'renderer',
              inputs: { bundle: 'inputs' },
              outputs: {},
              writes: [],
              effects: ['submit'],
            },
          },
        },
      )
      if (!compiled.ok) throw new EngineFault(compiled.error)
      const group = createDisplayGroup(hooks)
      type Attempt = {
        frame: FrameInputs
        request: PresentationRequest
        installed: boolean
        accepted?: DisplayGroupReport
      }
      let active: Attempt | undefined
      let candidate: Attempt | undefined
      let pending: Ticket | undefined
      let busy = false,
        closed = false
      const opened = compiled.value.open({
        scope,
        initial: {},
        sources: { bundle: { scope: owner, source } },
        authorize: () => ok({}),
        prepare(job) {
          if (!same(job.reads.bundle, candidate?.frame.stamp))
            return { status: 'failed', error: issue('render.staleInput'), retry: false }
          pending = job.ticket
          return { status: 'pending' }
        },
        commit() {
          try {
            if (active!.request.authorize && !active!.request.authorize())
              return { status: 'failed', error: issue('render.authority'), retry: false }
            active!.accepted = group.render(active!.request)
            return { status: 'committed', warnings: [] }
          } catch (error) {
            const cause = error instanceof EngineFault ? error.data : issue('render.submit')
            return { status: 'failed', error: cause, retry: cause.context.retry === true }
          }
        },
        discard() {
          pending = undefined
        },
      })
      if (!opened.ok) throw new EngineFault(opened.error)
      const session = opened.value
      return {
        /** Pin a complete bundle before updating any participant. Repeating a sequence retains that cut. */
        async render(input: PresentationRequest): Promise<Result<PresentedFrame>> {
          if (closed || busy) return err(issue('render.busy'))
          busy = true
          try {
            if (active?.request.seq === input.seq) {
              const { request } = active
              if (
                request.world !== input.world ||
                request.selection !== input.selection ||
                request.lease !== input.lease ||
                request.extracted?.world !== input.extracted?.world ||
                !same(request.extracted, input.extracted) ||
                request.time !== input.time ||
                request.delta !== input.delta ||
                request.cut !== input.cut ||
                !same(request.cuts ?? {}, input.cuts ?? {}) ||
                request.committedThrough !== input.committedThrough ||
                request.cycleBudget !== input.cycleBudget ||
                request.views.length !== input.views.length ||
                request.views.some((v, i) => v !== input.views[i])
              )
                return err(issue('render.frameIdentity'))
              // A view can change in place while retaining its identity. A completed
              // group checks the original participants without resubmitting work.
              if (active.accepted) {
                const checked = attempt(() => group.render(request), 'effect', 'render.displayFrame')
                if (!checked.ok) return checked
              }
              candidate = active
              if (input.authorize && !input.authorize()) return err(issue('render.authority'))
            } else {
              const pinned = binding.pin()
              if (!pinned.ok) return pinned
              if (
                !same(pinned.value.stamp.scope, owner) ||
                pinned.value.stamp.at > input.committedThrough ||
                (active && input.committedThrough < active.request.committedThrough)
              )
                return err(issue('render.staleInput'))
              const scene = input.extracted
              if (input.selection && !input.selection.matches(pinned.value))
                return err(issue('render.staleInput'))
              if (
                scene &&
                (scene.world !== input.world ||
                  scene.tick !== pinned.value.tick ||
                  scene.at !== pinned.value.stamp.at ||
                  !same(scene.scope, owner) ||
                  !scene.revisions ||
                  typeof scene.revisions !== 'object' ||
                  Array.isArray(scene.revisions) ||
                  Object.values(scene.revisions).some((n) => !Number.isSafeInteger(n) || n < 0))
              )
                return err(issue('render.staleInput'))
              candidate = {
                request: {
                  ...input,
                  views: [...input.views],
                  cuts: { ...input.cuts },
                  ...(scene && {
                    extracted: {
                      ...scene,
                      scope: pinned.value.stamp.scope,
                      revisions: Object.freeze({ ...scene.revisions }),
                    },
                  }),
                },
                frame: pinned.value,
                installed: false,
              }
            }
            const { frame, request } = candidate
            if (request.selection && !request.selection.matches(frame))
              return err(issue('render.staleInput'))
            const started = session.advance({
              scope,
              clock: 'presentation',
              through: Math.round(request.time * 1e6),
              seq: request.seq,
              channel: 'frame',
              inputs: [frame.stamp],
              cuts: {
                bundle: {
                  scope: owner,
                  through: request.committedThrough,
                  revision: frame.stamp.revision,
                },
              },
            })
            if (!started.ok) return started
            active = candidate
            let result = started
            if (pending) {
              const ticket = pending
              pending = undefined
              try {
                if (!active.installed) {
                  const world = frame.apply(request.world)
                  for (const view of request.views) await view.update({ world })
                  active.installed = true
                }
              } catch (error) {
                const failure = error instanceof EngineFault ? error.data : issue('render.update')
                session.complete({ ticket, result: { status: 'failed', error: failure, retry: false } })
                return err(failure)
              }
              const finished = session.complete({ ticket, result: { status: 'ready', outputs: [] } })
              if (!finished.ok) return finished
              result = finished
            }
            const receipt = result.value.notices.at(-1)?.receipt
            if (receipt?.status === 'failed') return err(receipt.error)
            if (!active.accepted) return err(issue('render.waiting'))
            return ok({
              group: active.accepted,
              execution: result.value,
              inputTick: frame.tick,
              inputStamp: frame.stamp,
              stamp: frame.stamp,
              ...(request.extracted && { revisions: request.extracted.revisions }),
              committedThrough: request.committedThrough,
            })
          } finally {
            candidate = undefined
            busy = false
          }
        },
        /** Release frame work before disposing its views and the simulation binding. */
        dispose() {
          if (busy) throw new EngineFault(issue('render.busy'))
          if (closed) return
          closed = true
          group.dispose()
          session.dispose()
          active = candidate = undefined
        },
      }
    },
    'compile',
    'render.presentation',
  )
}
