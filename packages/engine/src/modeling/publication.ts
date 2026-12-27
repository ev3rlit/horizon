import { z } from 'zod'
import { execute, type Plan } from '../operation/index.js'
import { pool, type ResourceLease, type Slot } from '../context/resources.js'
import { checkTree, freeze, sameData } from '../declarations.js'
import { scopeSchema } from '../execution/schema.js'
import type { Scope, Ticket } from '../execution/types.js'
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
import { modelDisplayId, pickModelFace, type ModelArtifact, type ModelHit } from './artifact.js'
import { readModelInputs, type ModelInputCut, type ModelInputs } from './comparison.js'
import type { ModelAssets } from './deform.js'
import { modelEditingPlan } from './editing-plan.js'
import { openModelSource, type EvaluatedModel } from './evaluate.js'
import { applyModelRequests, type ModelChange, type ModelRequest } from './request.js'
import {
  checked,
  fail,
  modelOptionPath,
  workshop,
  type ModelDefinitions,
  type ModelSource,
} from './source.js'

export type ModelFrame = Readonly<{
  scope: Scope
  view: string
  device: number
  tick?: number
  serial: number
  frame: number
  displayRevision: number
  quality?: 'preview' | 'detail'
  evaluation: number
  revision: number
}>

export type ModelDisplay = Readonly<{ frame: ModelFrame; artifact: ModelArtifact }>
export type ModelDraft = Readonly<{ request: number; batch: readonly ModelRequest[] | { undo: number } }>
type Calculation = Readonly<{
  /** Linked by the host when opening the document. Input names must have direct producer stamps. */
  plan: Plan
  bindings: readonly Readonly<{ call: string; field: string; output: string }>[]
}>
type Calculated = Readonly<{
  cut: ModelInputCut
  outputs: Readonly<Record<string, ModelRequest['edit']['value']>>
}>
export type ModelDocumentState = Readonly<{
  scope: Scope
  latest: number
  draft: ModelDraft
  evaluation: number
  model: EvaluatedModel
  /** Full results from the same input cut as this evaluation, including selection keys. */
  calculated?: Calculated
  view?: ModelFrame
  file?: { revision: string; evaluation: number }
  diagnostic?: EngineIssue
}>
export type ModelJob = Readonly<{
  request: number
  ticket: Ticket
  /** Resolve once. Superseded jobs and duplicate completions cannot update diagnostics. */
  complete(): Result<ModelChange>
  /** Cancel a pending evaluation, preserving the last accepted source. */
  cancel(): void
}>
export type ModelPreparation = Readonly<{
  /** The producer supplies a complete cut and can revoke it before completion. */
  inputs?: { cut: ModelInputCut; snapshot?: ModelInputs; current: (cut: ModelInputCut) => boolean }
  /** Release the producer's temporary input lease after completion or cancellation. */
  release?: () => void
}>

export type ModelPresentation = Readonly<{
  view: string
  device: number
  /** An animated submission must return the matching pose stamp on the artifact. */
  tick?: number
  /** Use an independent display revision for animated geometry within a single edit. */
  displayRevision?: number
  /** Within one evaluated edit and tick, never replace an acknowledged detail frame with a preview. */
  quality?: 'preview' | 'detail'
  /** Submit the view off screen. Resolve confirmed with its actual frame number after the backend acknowledges it. */
  submit: (
    model: EvaluatedModel,
    signal: AbortSignal,
  ) => Promise<ResourceLease<ModelArtifact> & { confirmed: Promise<number> }>
}>
export type ModelDocument = Readonly<{
  /** Inspect the current draft and independent evaluation, view and file versions. */
  read(): ModelDocumentState
  /** Reserve a request number before validating the new values. */
  stage(input: ModelRequest | readonly ModelRequest[], preparation?: ModelPreparation): Result<ModelJob>
  /** Restore the preceding successful source as a fresh revision. */
  undo(revision: number): Result<ModelChange>
  /** Publish a prepared view and its picking map together once the frame has been confirmed. */
  present(target: ModelPresentation): Promise<Result<ModelFrame>>
  /** Withdraw a lost display generation without changing the CPU result. */
  invalidate(view: string, device: number): void
  /** Keep the confirmed geometry available to one additional reader until release. */
  retain(): Result<ResourceLease<ModelDisplay>>
  /** Resolve a visible triangle only on the same document, frame and editor revision. */
  pick(frame: ModelFrame, hit: ModelHit): ReturnType<typeof pickModelFace>
  /** Persist the specified accepted source. The writer must recheck the guard immediately before replacement. */
  save(
    revision: number,
    expected: string,
    write: (source: ModelSource, guard: () => void) => Promise<string>,
  ): Promise<Result<string>>
  /** Cancel pending evaluations and release this document's display lease. */
  dispose(): void
}>

/** Recompute every bound value from a single detached input. A proposal cannot substitute
 * an older aggregate just because the table revision or the number of matches is unchanged. */
function calculate(
  calculation: Calculation,
  snapshot: ModelInputs,
  base: EvaluatedModel,
  requests: readonly ModelRequest[],
): Calculated {
  const { cut, values } = snapshot
  const { plan, bindings } = calculation
  const names = plan.explain().inputs
  if (
    !names.length ||
    names.length !== cut.stamps.length ||
    cut.stamps.some((stamp) => stamp.source.length !== 1 || !names.includes(stamp.source[0])) ||
    !values ||
    typeof values !== 'object' ||
    Array.isArray(values)
  )
    fail('inputCut', ['cut', 'stamps'])
  const inputs = Object.fromEntries(names.map((name) => [name, Reflect.get(values, name)]))
  const result = checked(execute(plan, { inputs, seed: cut.seed, tick: cut.stamps[0].at }))
  checkTree(result)
  const outputs = z.record(z.string(), z.json()).parse(result)
  if (!bindings.length || bindings.length !== requests.length) fail('inputBinding', ['bindings'])
  const remaining = new Map(requests.map(({ edit }) => [JSON.stringify([edit.call, edit.field]), edit]))
  for (const { call, field, output } of bindings) {
    const key = JSON.stringify([call, field])
    const edit = remaining.get(key)
    if (!edit || !Object.hasOwn(outputs, output)) fail('inputBinding', ['bindings', output])
    remaining.delete(key)
    if (!sameData(edit.value, outputs[output]))
      fail('inputValue', modelOptionPath(base.plan, call, field), {
        expected: outputs[output],
        actual: edit.value,
      })
  }
  return freeze({ cut, outputs })
}

/** Open a scoped editor with independent Execution tickets, revocable frame publication and
 * explicit file commits. The host assigns a new scope generation on every reopen. */
export function openModelDocument(
  source: unknown,
  options: {
    scope: Scope
    definitions?: ModelDefinitions
    assets?: ModelAssets
    fileRevision?: string
    initialRequest?: number
    /** Check host-owned assembly constraints on the initial model and each candidate before commit. */
    validateCandidate?: (candidate: EvaluatedModel) => Result<void>
    /** Require every forward edit to match the bound operation on an approved snapshot. */
    calculation?: Calculation
  },
): Result<ModelDocument> {
  return attempt(() => {
    const scope = freeze(scopeSchema.parse(options.scope))
    const definitions = options.definitions ?? workshop
    const assets = options.assets && freeze(structuredClone(options.assets))
    let model = checked(openModelSource(source, definitions, 0, assets))
    const validateCandidate = options.validateCandidate
    if (validateCandidate) checked(validateCandidate(model))
    let latest = options.initialRequest ?? 0
    if (!Number.isSafeInteger(latest) || latest < 0) fail('revision', ['initialRequest'])
    let evaluation = latest
    let draft: ModelDraft = freeze({ request: latest, batch: [] })
    const calculation = options.calculation && {
      plan: options.calculation.plan,
      bindings: freeze(structuredClone(options.calculation.bindings)),
    }
    let calculated: Calculated | undefined
    let previous: ModelSource | undefined
    let diagnostic: EngineIssue | undefined
    let file =
      options.fileRevision === undefined
        ? undefined
        : freeze({ revision: options.fileRevision, evaluation })
    let closed = false,
      saving = false,
      serial = 0
    const jobs = new Set<() => void>()
    let display: Slot<ModelDisplay> | undefined
    let pending: { controller: AbortController; view: string; device: number } | undefined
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
      if (closed) fail('closed', [])
    }
    function prepare(batch: ModelDraft['batch'], preparation?: ModelPreparation): ModelJob {
      ensureOpen()
      const base = model
      const requests = 'undo' in batch ? [] : batch
      for (const request of requests) {
        if (!sameData(request.scope, scope)) fail('stale', ['scope'])
        if (
          request.edit.document !== model.plan.source.id ||
          request.edit.revision !== model.plan.revision
        )
          fail('stale', ['revision'])
        if (request.expectedFileRevision !== file?.revision) fail('stale', ['expectedFileRevision'])
      }
      if (!Number.isSafeInteger(latest + 1)) fail('revision', [])
      const request = ++latest
      pending?.controller.abort()
      draft = freeze({ request, batch })
      diagnostic = undefined
      const { inputs, release } = preparation ?? {}
      const drop = releaseOnce(release)
      const current = inputs?.current
      let next: Calculated | undefined
      const change = attempt(() => {
        if (!('undo' in batch) && calculation && !inputs) fail('deferred', ['cut'])
        if (inputs) {
          if (!calculation) fail('inputBinding', ['calculation'])
          if (typeof current !== 'function') fail('inputCut', ['current'])
          const { cut, snapshot } = inputs
          if (
            !sameData(cut.scope, scope) ||
            cut.request !== request ||
            cut.baseRevision !== base.plan.revision ||
            cut.seed !== base.plan.source.seed ||
            cut.definition !== base.plan.contentId
          )
            fail('inputCut', ['cut'])
          const authorized = checked(readModelInputs(cut, snapshot))
          if (!authorized) fail('deferred', ['cut'])
          next = calculate(calculation, authorized, base, requests)
        }
        function accept(candidate: ModelChange) {
          if (validateCandidate) checked(validateCandidate(candidate.model))
          return candidate
        }
        if ('undo' in batch) {
          if (!previous) fail('noUndo', [])
          // Undo restores the source, but cannot authorize an old input cut for a new request.
          return accept({
            model: checked(openModelSource(previous, definitions, batch.undo + 1, assets)),
            edits: [],
          })
        }
        return accept(
          checked(
            applyModelRequests(
              base,
              { scope, fileRevision: file?.revision },
              batch,
              definitions,
              assets,
            ),
          ),
        )
      })
      const job = checked(
        modelEditingPlan().open({
          scope,
          sources: { edit: { scope, source: ['edit'] } },
          initial: {},
          authorize: () => ok({ source: scope.id }),
          prepare: () => ({ status: 'pending' }),
          commit() {
            const revoked = request === latest && current && next && current(next.cut) !== true
            if (closed || request !== latest || base !== model)
              return { status: 'failed', retry: false, error: issue('model.stale') }
            if (!change.ok || revoked) {
              diagnostic = change.ok ? issue('model.inputCut', { path: ['cut'] }) : change.error
              return { status: 'failed', retry: false, error: diagnostic }
            }
            previous = base.plan.source
            calculated = next
            model = change.value.model
            evaluation = request
            return { status: 'committed', warnings: [] }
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
        if (request === latest) {
          draft = freeze({ request: evaluation, batch: [] })
          diagnostic = undefined
        }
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
              throw new EngineFault(issue(closed ? 'execution.closed' : 'execution.staleCompletion'))
            try {
              const notice = checked(job.complete({ ticket, result: { status: 'ready', outputs: [] } }))
                .notices[0]
              if (!notice) fail('unpublished', [])
              if (notice.receipt.status === 'failed') throw new EngineFault(notice.receipt.error)
              return checked(change)
            } finally {
              job.dispose()
              drop()
            }
          })
        },
      })
    }
    const document: ModelDocument = {
      read: () =>
        Object.freeze({
          scope,
          latest,
          draft,
          evaluation,
          model,
          calculated,
          view: display?.value.frame,
          file,
          diagnostic,
        }),
      stage(input, preparation) {
        return attempt(() => {
          checkTree(input)
          const batch: readonly ModelRequest[] = Array.isArray(input) ? input : [input as ModelRequest]
          if (!batch.length) fail('argument', [])
          return prepare(structuredClone(batch), preparation)
        })
      },
      undo(revision) {
        return attempt(() => {
          if (revision !== model.plan.revision) fail('stale', ['revision'])
          return checked(prepare({ undo: revision }).complete())
        })
      },
      async present({ view, device, tick, quality, displayRevision = model.plan.revision, submit }) {
        const shown = display?.value.frame
        if (
          shown &&
          shown.view === view &&
          shown.device === device &&
          shown.evaluation === evaluation &&
          shown.tick === tick &&
          ((quality === 'preview' && shown.quality === 'detail') ||
            (quality &&
              shown.quality &&
              quality !== shown.quality &&
              displayRevision === shown.displayRevision))
        )
          return err(issue('model.staleDisplay', { path: ['quality'] }))
        const base = model,
          request = latest,
          id = ++serial
        const controller = new AbortController()
        const { signal } = controller
        const valid = () =>
          !closed && !signal.aborted && model === base && request === latest && id === serial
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
            const lease = await submit(base, inner)
            try {
              const frame = await lease.confirmed
              const { pose } = lease.value
              // Static documents may carry a view tick without changing their geometry.
              const matchingPose = pose
                ? tick !== undefined &&
                  pose.tick === tick &&
                  pose.owner === modelDisplayId(base) &&
                  pose.editRevision === base.plan.revision
                : tick === undefined || !base.parts.some((part) => part.deformation?.skin)
              if (
                !valid() ||
                !Number.isSafeInteger(frame) ||
                frame < 0 ||
                lease.value.revision !== displayRevision ||
                !matchingPose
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
                revision: base.plan.revision,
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
          if (draft.request === evaluation) diagnostic = undefined
          prior?.release()
          return ok(ready.value.frame)
        } catch (error) {
          const fault = asIssue(error, 'effect', 'model.presentation')
          const cause = fault.code === 'context.resource' ? (fault.cause ?? fault) : fault
          if (valid()) diagnostic = cause
          return err(cause)
        } finally {
          if (pending?.controller === controller) pending = undefined
          submissions.delete(key)
        }
      },
      invalidate(view, device) {
        if (closed || !Number.isSafeInteger(device) || device < 0) return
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
      pick(frame, hit) {
        return attempt(() => {
          ensureOpen()
          if (!display || !sameData(frame, display.value.frame) || frame.evaluation !== evaluation)
            fail('staleDisplay', ['frame'])
          const picked = checked(pickModelFace(display.value.artifact, hit))
          const owner = model.parts.find((part) => part.id === picked.part)
          if (!owner || !owner.solid.faces.some((face) => sameData(face.key, picked.face)))
            fail('selectionOwner', ['instance'])
          return picked
        })
      },
      async save(revision, expected, write) {
        const base = model,
          saved = evaluation
        const guard = () => {
          ensureOpen()
          if (base !== model || revision !== base.plan.revision || file?.revision !== expected)
            fail('stale', ['revision'])
        }
        if (saving) return err(issue('revision.busy'))
        saving = true
        try {
          guard()
          const value = await write(base.plan.source, guard)
          file = freeze({ revision: value, evaluation: saved })
          return ok(value)
        } catch (error) {
          const fault = asIssue(error, 'effect', 'model.save')
          if (!closed && base === model) diagnostic = fault
          return err(fault)
        } finally {
          saving = false
        }
      },
      dispose() {
        if (closed) return
        closed = true
        pending?.controller.abort()
        for (const cancel of jobs) cancel()
        previous = undefined
        display?.release()
        display = undefined
      },
    }
    return Object.freeze(document)
  })
}
