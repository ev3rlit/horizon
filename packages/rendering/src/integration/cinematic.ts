/** Connect independently clocked camera samples to the renderer's actual submission receipts. @module */
import { EngineFault, ok, err, issue, type Result, type Scope } from '../engine'
import { historyStep, type HistoryStep } from '../features/temporal/policy'
import type { ViewCamera, RenderView, RenderWorld } from '../host'
import type { FrameInputs } from './binding'
import { openPresentation } from './presentation'
import type { SubmissionReceipt } from './group'

export type CameraSample = Readonly<{
  time: number
  scale: readonly [number, number]
  history: HistoryStep
  candidate: {
    trace: { seq: number; view: string; inputDigest: string }
    observation: { scope: string; generation: number; at: number; revision: number; valid(): boolean }
  }
}>
type Accepted = SubmissionReceipt & { view: string }
type Lane = Extract<ReturnType<typeof openPresentation>, { ok: true }>['value']

/** A borrowed view with an independent producer cut. Rewind opens a new request clock. */
export function cinematicOutput<F extends CameraSample>(
  view: RenderView,
  scope: Scope,
  extract: (frame: F) => { world: RenderWorld; camera: ViewCamera; producerUs: number },
) {
  let lane: Lane | undefined,
    owner: Scope | undefined,
    serial = 0,
    busy = false,
    closed = false
  let permit: () => boolean = () => false
  let held: FrameInputs | undefined,
    priorTime = -Infinity
  let retry: { seq: number; input: string; world: RenderWorld; at: number } | undefined
  return {
    historyStep,
    async submit(sample: F): Promise<Result<Accepted>> {
      if (closed || busy) return err(issue('render.busy'))
      const { trace, observation: o } = sample.candidate
      if (trace.view !== view.id || !o.valid()) return err(issue('cine.authority'))
      busy = true
      permit = () => !closed && o.valid()
      try {
        if (retry && (trace.seq !== retry.seq || retry.input !== trace.inputDigest))
          return err(issue('render.frameIdentity'))
        if (!retry) {
          const { camera, world, producerUs: at } = extract(sample)
          if (!Number.isSafeInteger(at) || at < 0) return err(issue('render.staleInput'))
          if (
            lane &&
            (sample.time < priorTime ||
              at < held!.stamp.at ||
              o.scope !== owner?.id ||
              o.generation !== owner?.generation)
          ) {
            lane.dispose()
            lane = undefined
          }
          owner = { id: o.scope, generation: o.generation }
          held = {
            stamp: { scope: owner, at, revision: ++serial, source: ['camera'], clock: 'producer' },
            tick: o.at,
            values: {},
            apply: (w) => w,
            raster() {
              throw new Error('No raster port bound')
            },
          }
          if (!lane) {
            const opened = openPresentation(
              { ...scope, generation: scope.generation + serial },
              { pin: () => ok(held!) },
            )
            if (!opened.ok) return opened
            lane = opened.value
          }
          await view.update({ camera, scale: sample.scale })
          if (!o.valid() || closed) return err(issue('cine.authority'))
          // The renderer owns previous instance transforms and uploads per world id.
          // Independent clocks must not overwrite each other's previous transforms.
          // Keep the exact same wrapper for a retry and a stable id across samples.
          const id = JSON.stringify(['cinematic', scope.id, scope.generation, view.id, world.id])
          retry = { seq: trace.seq, input: trace.inputDigest, world: { ...world, id }, at }
        }
        const result = await lane!.render({
          views: [view],
          world: retry.world,
          time: sample.time,
          delta: sample.history.delta,
          cut: sample.history.cut,
          seq: trace.seq,
          committedThrough: retry.at,
          authorize: () => permit(),
        })
        if (!result.ok) {
          if (result.error.context.retry === true)
            return err(issue('render.frameDropped', { cause: result.error }))
          return result
        }
        priorTime = sample.time
        retry = undefined
        const receipt = result.value.group.submissions.find((s) => s.view === view.id)
        return receipt ? ok({ ...receipt, view: view.id }) : err(issue('cine.uncertain'))
      } catch (e) {
        return err(e instanceof EngineFault ? e.data : issue('render.submit'))
      } finally {
        busy = false
        if (closed) lane?.dispose()
      }
    },
    dispose() {
      closed = true
      if (!busy) lane?.dispose()
    },
  }
}
