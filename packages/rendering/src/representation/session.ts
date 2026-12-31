import { observation } from '../engine'
import type { FrameInputs } from '../integration/binding'
import type { DisplayIdentity, HostContext, RenderView } from '../host/types'
import { acceptedBy, type SubmissionReceipt } from '../host/view'
import { fail } from '../ir/fault'
import { freeze, same } from '../ir/data'
import type { Program } from './contract'
import { plan, version, type Budget, type Consumer, type Decision, type PageCost } from './planner'

type Read = observation.Observation
export type DisplayCut = Readonly<{
  decision: Decision
  matches(frame: FrameInputs): boolean
  check(seq: number, views: readonly RenderView[]): void
  accept(receipt: SubmissionReceipt): void
  value(consumer: string, context?: HostContext): unknown
}>
export const selections = new WeakMap<DisplayIdentity, DisplayCut>()
const stale = (): never =>
  fail('staleInput', ['selection'], 'Expired or inconsistent representation selection.', {}, 'runtime')

/** Read exactly the cut used to stage this view. Planning probes cannot read a live selection. */
export function selected(context: HostContext) {
  const display = context.display
  if (!display) return undefined
  const cut = selections.get(display) ?? stale()
  return cut.value(display.view, context)
}

/** Effectful consumers recheck published evidence, even after planning. */
export type Publication = Readonly<{
  valid(read: Read, page: PageCost, fields: readonly string[]): boolean
  resolve?(read: Read, field: string): unknown
}>

/** Headless consumer and display use the same planner. An absent reply is never an empty hit. */
export function query(
  program: Program,
  read: Read,
  requests: readonly Consumer[],
  budget: Budget,
  publication?: Publication,
) {
  const decision = plan(program, read, requests, budget)
  const choices = decision.current?.choices ?? []
  const evidence = choices.flatMap((c) => {
    const route = requests.find((r) => r.id === c.consumer)!.routes.find((r) => r.offer === c.offer)!
    const fields = program.offers.find((o) => o.id === c.offer)!.fields
    return (route.pages ?? []).map((p) => ({
      page: decision.current!.pages.find((q) => q.id === p.id)!,
      fields,
    }))
  })
  const valid = () =>
    observation.valid(read) &&
    evidence.every(({ page, fields }) => publication?.valid(read, page, fields) === true)
  if (!valid()) stale()
  const values = program.evaluate(
    read,
    choices.map((v) => v.offer),
    publication?.resolve ? (field) => publication.resolve!(read, field) : undefined,
  )
  if (!valid()) stale()
  return {
    decision,
    valid,
    value(consumer: string) {
      if (!valid()) return stale()
      const index = choices.findIndex((c) => c.consumer === consumer)
      if (index < 0)
        fail(
          'notReady',
          [consumer],
          'No complete eligible result.',
          { status: decision.status },
          'runtime',
        )
      return values[index]
    },
  }
}

type History = Readonly<{
  sequence: number
  offer: string
  phase: number
  submission: number
  deviceGeneration: number
  planHash: string
  revision: number
  origin: number
  demand: string
  eye?: Consumer['eye']
}>
type DisplayOptions = Readonly<{
  seq: number
  deviceGeneration: number
  elapsedMs?: number
  cuts?: readonly string[]
}>
/** One timeline per independent producer. Publishing a newer edit invalidates old, unaccepted work.
 * An observation is borrowed. Its caller retains the right to revoke it at any time.
 */
export function open(program: Program, publication?: Publication) {
  const history = new Map<string, History>()
  const acceptedViews = new Map<string, WeakRef<RenderView>>()
  const recent: { owner: string; entry: History; view: WeakRef<RenderView> }[] = []
  // Keep a single immutable projection while both the pin and the publication remain valid.
  let cached: { ids: readonly string[]; values: readonly unknown[]; valid: () => boolean } | undefined
  const displayProgram: Program = {
    ...program,
    evaluate(read, ids, resolve) {
      if (cached && same(ids, cached.ids) && cached.valid()) return cached.values
      const values = program.evaluate(read, ids, resolve)
      cached = { ids, values, valid: () => false }
      return values
    },
  }
  let current: Read | undefined,
    active: DisplayCut | undefined,
    last = -1,
    closed = false
  function publish(read: Read) {
    if (closed || !observation.valid(read)) return stale()
    if (current === read) return
    if (
      current &&
      (read.scope !== current.scope ||
        read.generation !== current.generation ||
        read.producerClock !== current.producerClock ||
        read.frameOfReference !== current.frameOfReference ||
        read.source !== current.source ||
        read.revision < current.revision ||
        read.at < current.at ||
        (read.revision === current.revision &&
          read.at === current.at &&
          !same(read.values, current.values)))
    )
      return stale()
    current = read
    cached = undefined
    active = undefined
  }

  function prepare(requests: readonly Consumer[], budget: Budget, options: DisplayOptions) {
    const read = current ?? stale()
    const { seq, deviceGeneration } = options
    if (
      !Number.isSafeInteger(seq) ||
      seq < 0 ||
      seq <= last ||
      !Number.isSafeInteger(deviceGeneration) ||
      deviceGeneration < 1
    )
      return stale()
    const cuts = new Set(options.cuts)
    const consumers = structuredClone(requests)
    const prior = (r: Consumer) => {
      const old = history.get(r.id)
      if (
        !old ||
        cuts.has(r.id) ||
        old.deviceGeneration !== deviceGeneration ||
        old.origin !== read.originRevision ||
        old.revision !== read.revision ||
        old.demand !== r.demand ||
        !same(old.eye?.size, r.eye?.size) ||
        old.eye?.camera.projection !== r.eye?.camera.projection
      )
        return undefined
      return old
    }
    const result = query(
      displayProgram,
      read,
      consumers.map((c) => ({ ...c, previous: prior(c)?.offer })),
      { ...budget, now: seq },
      publication,
    )
    const decision = result.decision
    if (cached) cached.valid = result.valid
    if (!decision.current) {
      active = undefined
      last = seq
      const late = requests.map((r) => {
        const policy = program.source.demands.find((d) => d.id === r.demand)!.late
        if (policy === 'required') return { id: r.id, status: 'missing' }
        const readiness = observation.readiness(
          policy === 'markedProxy' ? 'preview' : 'play',
          false,
          options.elapsedMs ?? 0,
          policy,
        )
        return { id: r.id, status: readiness.ok ? readiness.value : readiness.error.code }
      })
      return { decision, late, selection: null }
    }
    const choices = decision.current.choices
    const participants = new Map<string, RenderView>(),
      seen = new Set<string>()
    const validate = () => {
      if (closed || current !== read || active !== selection || !result.valid()) stale()
    }
    const selection: DisplayCut = Object.freeze({
      decision,
      matches(frame: FrameInputs) {
        return (
          active === selection &&
          current === read &&
          result.valid() &&
          frame.tick === read.at &&
          frame.stamp.scope.id === read.scope &&
          frame.stamp.scope.generation === read.generation &&
          frame.stamp.clock === read.producerClock &&
          frame.stamp.revision === read.revision
        )
      },
      check(sequence: number, views: readonly RenderView[]) {
        validate()
        if (
          sequence !== seq ||
          views.length !== choices.length ||
          new Set(views.map((v) => v.id)).size !== views.length ||
          views.some(
            (v) =>
              !choices.some((c) => c.consumer === v.id) ||
              v.deviceGeneration !== deviceGeneration ||
              (participants.has(v.id) && participants.get(v.id) !== v),
          )
        )
          stale()
        for (const v of views) participants.set(v.id, v)
      },
      accept(receipt: SubmissionReceipt) {
        const id = receipt.owner
        if (id === null || seen.has(id)) return
        validate()
        const participant = participants.get(id) ?? stale()
        if (
          receipt.sequence !== seq ||
          receipt.deviceGeneration !== deviceGeneration ||
          !acceptedBy(receipt, participant)
        )
          stale()
        const offer = choices.find((c) => c.consumer === id)!.offer
        const request = consumers.find((c) => c.id === id)!
        const old = prior(request)
        seen.add(id)
        acceptedViews.set(id, new WeakRef(participant))
        history.set(
          id,
          freeze({
            offer,
            sequence: seq,
            phase: (receipt.cut || old?.offer !== offer ? 0 : old.phase) + 1,
            submission: receipt.submission,
            deviceGeneration,
            planHash: receipt.planHash,
            revision: read.revision,
            origin: read.originRevision,
            demand: request.demand,
            eye: request.eye,
          }),
        )
        recent.push({ owner: id, entry: history.get(id)!, view: acceptedViews.get(id)! })
        if (recent.length > 64) recent.shift()
      },
      value(id: string, context?: HostContext) {
        validate()
        const eye = consumers.find((c) => c.id === id)?.eye
        if (eye && context && (!same(eye.camera, context.camera) || !same(eye.size, context.renderSize)))
          stale()
        return context ? result.value(id) : structuredClone(result.value(id))
      },
    })
    last = seq
    active = selection
    return { decision, late: [], selection }
  }
  function previous(id: string) {
    const entry = history.get(id)
    if (
      current &&
      observation.valid(current) &&
      entry?.revision === current.revision &&
      entry.origin === current.originRevision
    )
      return entry
  }
  /** Join a delayed GPU timer to the accepted view and its measured CPU interval.
   * For a delayed result supply the original CPU measurement with its submission ID. */
  function measure(
    id: string,
    sample: Readonly<{ profile: string; setupMs: number; cpu?: { submission: number; ms: number } }>,
  ) {
    const view = acceptedViews.get(id)?.deref()
    if (!view || !previous(id)) return
    const report = view.inspect(),
      timing = report.timing
    if (!timing || timing.deviceGeneration !== view.deviceGeneration || timing.gpu == null) return
    const old = recent.find(
      (r) =>
        r.owner === id &&
        r.view.deref() === view &&
        r.entry.submission === timing.submission &&
        r.entry.deviceGeneration === timing.deviceGeneration,
    )?.entry
    if (
      !old ||
      view.plan.hash !== old.planHash ||
      old.revision !== current?.revision ||
      old.origin !== current?.originRevision
    )
      return
    const cpuMs =
      sample.cpu?.submission === old.submission
        ? sample.cpu.ms
        : report.submission === old.submission
          ? report.metrics['render.frame.cpu.duration']
          : undefined
    if (cpuMs === undefined) return
    if (
      !sample.profile ||
      ![cpuMs, sample.setupMs, timing.gpu].every((x) => Number.isFinite(x) && x >= 0)
    )
      stale()
    return freeze({
      consumer: id,
      offer: old.offer,
      sequence: old.sequence,
      submission: old.submission,
      planHash: old.planHash,
      deviceGeneration: old.deviceGeneration,
      measurement: { profile: sample.profile, cpuMs, setupMs: sample.setupMs, gpuMs: timing.gpu },
    })
  }
  return Object.freeze({
    publish,
    prepare,
    previous,
    measure,
    valid: (stamp: ReturnType<typeof version>) =>
      !!current && observation.valid(current) && same(version(current), stamp),
    close() {
      closed = true
      current = undefined
      active = undefined
      cached = undefined
      history.clear()
      recent.length = 0
      acceptedViews.clear()
    },
  })
}
