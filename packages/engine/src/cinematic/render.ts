/** Compose a scoped scene session, an immutable camera sample and a presentation port. @module */
import type { Plan } from './plan.js'
import { sameReference, type OpenOptions, type Request, type Trace, type Candidate } from './session.js'
import { trajectory, type Proposal } from './trajectory.js'
import { type Control, type Observation as Subject, type Pose } from '../camera/index.js'
import { snapshot, digest } from './data.js'
import { fail, ok, type Result } from './result.js'
import { pin, readiness } from '../observation/index.js'

export type Transition = Readonly<{
  time: number
  sameScope: boolean
  sameProjectionModel: boolean
  scale: readonly [number, number]
  continuity: 'seek' | 'cameraCut' | 'worldReplaced' | 'handoff' | 'continuous'
}>
export type History = Readonly<{ cut: boolean; delta: number; storage: 'keep' | 'reset' | 'revalidate' }>
export type Frame = Readonly<{
  candidate: Candidate
  pose: Pose
  time: number
  history: History
  scale: readonly [number, number]
  quality: 'exact' | 'safeView' | 'markedProxy'
}>
export type Receipt = Readonly<{
  submission: number
  view: string
  sequence: number
  cut: boolean
  delta: number
  deviceGeneration: number
}>
export interface Output {
  historyStep(last: Transition | null, next: Transition): History
  submit(frame: Frame): Promise<Result<Receipt>>
}
export type DisplayRequest = Request & {
  scale?: readonly [number, number]
  aspect: number
  control?: Partial<Omit<Control, 'dt' | 'seq' | 'aspect' | 'progress'>>
  ready?: boolean
  elapsedMs?: number
  fallback?: Pose
}
export type PresentationOptions = OpenOptions & {
  /** Supply closed film-frame inputs for a stateful rig seek. Reads must stay in the same take and coordinate frame. */
  readFrame?: (frame: number) => Result<Pick<DisplayRequest, 'observation' | 'aspect' | 'control'>>
}
export type Accepted = {
  trace: Trace
  receipt: Receipt
  history: History
  pose: Pose
  quality: Frame['quality']
}
export type Presentation = {
  present(input: DisplayRequest): Promise<Result<Accepted>>
  inspect(): Accepted | undefined
  dispose(): void
}

/** Map the selected socket to a rig input, without passing the game to the renderer. */
export function subject(candidate: Candidate): Result<Subject> {
  const { rig } = candidate.selection
  const data = candidate.observation.values[rig.target]
  if (!data || typeof data !== 'object' || !Object.hasOwn(data, rig.anchor))
    return fail('missing', [rig.target, rig.anchor])
  const target = (data as Record<string, Subject['target']>)[rig.anchor]
  if (!Array.isArray(target) || target.length !== 3 || !target.every(Number.isFinite))
    return fail('pose', [rig.target, rig.anchor])
  const stage = candidate.observation.values.stage as Subject['space']
  return ok({ target, generation: candidate.observation.generation, ...(stage ? { space: stage } : {}) })
}
/** Present accepted samples in a view-local history. Only an explicit pre-submit rejection permits a retry. */
export function presentation(
  plan: Plan,
  options: PresentationOptions,
  output: Output,
  resolve: (c: Candidate) => Result<Subject> = subject,
): Result<Presentation> {
  const opened = plan.open(options)
  if (!opened.ok) return opened
  const session = opened.value
  const camera = trajectory(plan, options, resolve)
  const { use, grant } = options
  let last: Transition | null = null,
    accepted: Accepted | undefined
  let closed = false,
    busy = false,
    uncertain = false,
    retryKey: string | undefined,
    retryPose: Proposal | undefined,
    acceptedKey: string | undefined
  return ok({
    inspect: () => accepted,
    dispose() {
      closed = true
      retryPose = undefined
      camera.reset()
      session.dispose()
    },
    async present(input) {
      if (closed || busy || uncertain) return fail(closed ? 'stale' : busy ? 'pending' : 'uncertain')
      if (!grant.valid()) return fail('authority')
      let key: string
      try {
        // Hash the public projection only. Hidden values cannot influence duplicate detection.
        const { observation, ...request } = input
        const projected = pin(observation, grant)
        if (!projected.ok) return projected
        try {
          const {
            values,
            dependencies,
            permittedFields,
            scope,
            source,
            generation,
            revision,
            at,
            committedThrough,
            originRevision,
            producerClock,
            frameOfReference,
            quality,
          } = projected.value
          key = digest({
            request,
            values,
            dependencies,
            permittedFields,
            scope,
            source,
            generation,
            revision,
            at,
            committedThrough,
            originRevision,
            producerClock,
            frameOfReference,
            quality,
          })
        } finally {
          projected.value.release()
        }
      } catch {
        return fail('schema')
      }
      if (accepted?.trace.seq === input.seq) return key === acceptedKey ? ok(accepted) : fail('conflict')
      if (retryKey && key !== retryKey) return fail('conflict')
      const quality = readiness(
        use,
        input.ready !== false,
        input.elapsedMs ?? 0,
        plan.scene.uses[use]!.late,
      )
      if (!quality.ok) return quality
      if (quality.value === 'waiting' || (quality.value !== 'exact' && !input.fallback))
        return fail('notReady')
      const prepared = session.prepare(input)
      if (!prepared.ok) return prepared
      busy = true
      const c = prepared.value
      let submitted = false
      try {
        const { clock } = plan.scene
        const time = clock.origin[0] / clock.origin[1] + (input.frame * clock.rate[1]) / clock.rate[0]
        const prev = accepted?.trace
        const cut = prev && plan.data.cuts.some((at) => prev.frame < at && at <= input.frame)
        const scale = input.scale ?? [1, 1]
        const next = retryPose
          ? ok(retryPose)
          : quality.value === 'exact'
            ? camera.prepare(c, input)
            : undefined
        if (next && !next.ok) {
          session.discard(c)
          return next
        }
        retryKey = undefined
        retryPose = undefined
        const pose = snapshot(next ? next.value.state.display : input.fallback!)
        const same = !!prev && sameReference(prev, c.observation) && accepted?.quality === quality.value
        const transition: Transition = snapshot({
          time,
          scale,
          sameScope: same,
          sameProjectionModel: !accepted || accepted.pose.lens.kind === pose.lens.kind,
          continuity:
            input.intent === 'seek' || input.intent === 'resume'
              ? 'seek'
              : cut
                ? 'cameraCut'
                : input.frame === plan.scene.end.at
                  ? 'handoff'
                  : 'continuous',
        })
        const history = output.historyStep(last, transition)
        if (!c.observation.valid()) {
          session.discard(c)
          return fail('authority')
        }
        submitted = true
        const receipt = await output.submit({
          candidate: c,
          time,
          pose,
          history,
          scale: transition.scale,
          quality: quality.value,
        })
        if (closed) return fail('stale')
        if (!receipt.ok) {
          if (receipt.error.code === 'render.projection') {
            session.discard(c)
            return fail('projection')
          }
          const again =
            receipt.error.code === 'render.frameDropped' || receipt.error.code === 'cine.notSubmitted'
          uncertain = !again
          session.discard(c, again)
          if (again) {
            retryKey = key
            retryPose = next?.value
          }
          return receipt
        }
        const r = receipt.value
        if (
          r.sequence !== c.trace.seq ||
          r.view !== c.trace.view ||
          r.cut !== history.cut ||
          r.delta !== history.delta ||
          !Number.isSafeInteger(r.deviceGeneration) ||
          r.deviceGeneration < 0 ||
          !Number.isSafeInteger(r.submission) ||
          r.submission < 0 ||
          (accepted &&
            (r.deviceGeneration !== accepted.receipt.deviceGeneration ||
              r.submission <= accepted.receipt.submission))
        ) {
          uncertain = true
          session.discard(c)
          return fail('uncertain')
        }
        const committed = session.commit(c, r.submission, next?.value.state ?? null)
        if (!committed.ok) {
          uncertain = true
          return committed
        }
        if (next) next.value.accept()
        else camera.reset()
        last = transition
        acceptedKey = key
        accepted = snapshot({
          trace: committed.value,
          receipt: r,
          pose,
          history,
          quality: quality.value,
        })
        return ok(accepted)
      } catch {
        uncertain = submitted
        session.discard(c)
        return fail(submitted ? 'uncertain' : 'prepare')
      } finally {
        busy = false
      }
    },
  })
}
