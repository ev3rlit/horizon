import { z } from 'zod'
import { execute, type Plan } from '../operation/index.js'
import type { ResourceLease } from '../context/resources.js'
import { checkTree, freeze, sameData } from '../declarations.js'
import { scopeSchema } from '../execution/schema.js'
import type { Scope, Ticket } from '../execution/types.js'
import { attempt, err, issue, type EngineIssue, type Result } from '../result.js'
import { modelDisplayId, pickModelFace, type ModelArtifact, type ModelHit } from './artifact.js'
import { readModelInputs, type ModelInputCut, type ModelInputs } from './comparison.js'
import type { ModelAssets } from './deform.js'
import { modelFrames, modelWrites, scheduleModelJob } from './publication-channel.js'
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
    let closed = false
    const jobs = new Set<() => void>()
    const save = modelWrites<ModelSource>()
    const frames = modelFrames(
      scope,
      () => closed,
      (error) => {
        if (error || draft.request === evaluation) diagnostic = error
      },
    )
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
      frames.abort()
      draft = freeze({ request, batch })
      diagnostic = undefined
      const { inputs, release } = preparation ?? {}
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
      return scheduleModelJob(scope, request, jobs, {
        closed: () => closed,
        release,
        cancel() {
          if (request === latest) {
            draft = freeze({ request: evaluation, batch: [] })
            diagnostic = undefined
          }
        },
        commit() {
          const revoked = request === latest && current && next && current(next.cut) !== true
          if (closed || request !== latest || base !== model) return err(issue('model.stale'))
          if (!change.ok || revoked) {
            diagnostic = change.ok ? issue('model.inputCut', { path: ['cut'] }) : change.error
            return err(diagnostic)
          }
          previous = base.plan.source
          calculated = next
          model = change.value.model
          evaluation = request
          return change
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
          view: frames.read()?.frame,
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
        const base = model,
          request = latest
        return frames.present({
          view,
          device,
          tick,
          quality,
          displayRevision,
          evaluation,
          revision: base.plan.revision,
          current: () => base === model && request === latest,
          submit: (signal) => submit(base, signal),
          accepts({ pose }) {
            // Static documents may carry a view tick without changing their geometry.
            return pose
              ? tick !== undefined &&
                  pose.tick === tick &&
                  pose.owner === modelDisplayId(base) &&
                  pose.editRevision === base.plan.revision
              : tick === undefined || !base.parts.some((part) => part.deformation?.skin)
          },
        })
      },
      invalidate: frames.invalidate,
      retain: frames.retain,
      pick(frame, hit) {
        return attempt(() => {
          ensureOpen()
          const display = frames.read()
          if (!display || !sameData(frame, display.frame) || frame.evaluation !== evaluation)
            fail('staleDisplay', ['frame'])
          const picked = checked(pickModelFace(display.artifact, hit))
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
        const result = await save(base.plan.source, guard, write, (revision) => {
          file = freeze({ revision, evaluation: saved })
        })
        if (!result.ok && !closed && base === model && result.error.code !== 'revision.busy')
          diagnostic = result.error
        return result
      },
      dispose() {
        if (closed) return
        closed = true
        frames.abort()
        for (const cancel of jobs) cancel()
        previous = undefined
        frames.dispose()
      },
    }
    return Object.freeze(document)
  })
}
