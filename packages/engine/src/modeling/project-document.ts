import { z } from 'zod'
import type { ResourceLease } from '../context/resources.js'
import { checkTree, freeze, sameData } from '../declarations.js'
import type { SourceSpan } from '../diagnostics.js'
import { scopeSchema } from '../execution/schema.js'
import type { Scope, Ticket } from '../execution/types.js'
import {
  EngineFault,
  asIssue,
  attempt,
  err,
  issue,
  ok,
  type EngineIssue,
  type Result,
  type SourcePath,
} from '../result.js'
import { pickModelFace, type ModelArtifact, type ModelHit } from './artifact.js'
import {
  compileModelProject,
  previousProjectModel,
  type ProjectPlan,
  type ProjectEvaluation,
} from './project-plan.js'
import { projectElement } from './project-output.js'
import { controlSpan, locateProjectOutput, type ProjectLocation } from './project-document-location.js'
export type { ProjectLocation } from './project-document-location.js'
import {
  readModelProject,
  readModelProjectSync,
  setProjectValues,
  type ProjectSource,
} from './project-source.js'
import type { ModelDisplay, ModelFrame } from './publication.js'
import { modelFrames, modelWrites, scheduleModelJob } from './publication-channel.js'
import { modelRequestSchema, type ModelRequest } from './request.js'
import { repickModelFace, type ModelRay, type ModelRepick } from './repick.js'
import type { ElementKey } from './solid.js'
import { checked, fail } from './source.js'

export type ProjectOpen = Readonly<{
  scope: Scope
  fileRevision?: string
  validateCandidate?: (candidate: ProjectEvaluation, source: ProjectSource) => Result<void>
}>
export type ProjectIntent = Readonly<
  { kind: 'preview'; drag: number } | { kind: 'detail'; drag?: number }
>
export type ProjectChange = Readonly<{
  kind: 'preview' | 'committed' | 'unchanged'
  request: number
  revision: number
  evaluation: number
}>
export type ProjectJob = Readonly<{
  request: number
  ticket: Ticket
  cancel(): void
  complete(): Result<ProjectChange>
}>
export type ProjectChangeSet = Readonly<{
  scope: Scope
  revision: number
  expectedFileRevision?: string
  changes: readonly (
    | { op?: 'replace'; path: string; beforeDigest: string; text: string }
    | { op: 'add'; path: string; text: string }
    | { op: 'remove'; path: string; beforeDigest: string }
  )[]
}>
export type ProjectArgument = Readonly<{
  id: string
  field: string
  label: string
  description?: string
  group?: string
  value: number
  unit: string
  min: number
  max: number
  step: number
  affects: string[]
  path: SourcePath
  source: SourceSpan
  definition: SourceSpan
}>
export type ProjectFrame = ModelFrame & Readonly<{ drag?: number; request?: number }>
export type ProjectPresentation = Readonly<{
  view: string
  device: number
  displayRevision?: number
  quality?: 'preview' | 'detail'
  submit: (
    model: ProjectEvaluation,
    signal: AbortSignal,
  ) => Promise<ResourceLease<ModelArtifact> & { confirmed: Promise<number> }>
}>
export type ProjectSelection = Readonly<{
  instance: string
  triangle: number
  location: ProjectLocation
  part: string
  face: ElementKey
  role?: string
  material?: string
  address: readonly string[]
  element?: ReturnType<typeof projectElement>
  preview: boolean
}>
export type ProjectReselection = Readonly<
  | { kind: 'face'; selection: ProjectSelection }
  | { kind: 'part'; part: string; instance: string; reason: 'preview' | 'topology' }
>
type Snapshot = Readonly<{ plan: ProjectPlan; source: ProjectSource }>
type Accepted = Snapshot & Readonly<{ model: ProjectEvaluation; revision: number; evaluation: number }>
export type ProjectState = Accepted &
  Readonly<{
    scope: Scope
    latest: number
    values: Readonly<Record<string, number>>
    preview?: ProjectEvaluation
    view?: ProjectFrame
    canUndo: boolean
    canRedo: boolean
    file?: { revision: string; evaluation: number }
    diagnostic?: EngineIssue
  }>
export type ProjectDocument = Readonly<{
  read(): ProjectState
  inspect(partId?: string): readonly ProjectArgument[]
  propose(field: string, value: number): Result<ModelRequest>
  stage(batch: ModelRequest | readonly ModelRequest[], intent?: ProjectIntent): Result<ProjectJob>
  stageSource(change: ProjectChangeSet): Promise<Result<ProjectJob>>
  edit(values: Partial<Record<string, number>>, intent?: ProjectIntent): Result<ProjectChange>
  cancel(): void
  undo(revision: number): Result<ProjectChange>
  redo(revision: number): Result<ProjectChange>
  present(target: ProjectPresentation): Promise<Result<ProjectFrame>>
  invalidate(view: string, device: number): void
  retain(): Result<ResourceLease<ModelDisplay>>
  locate(instance: string, triangle?: number): Result<ProjectLocation>
  pick(frame: ProjectFrame, hit: ModelHit): Result<ProjectSelection>
  reselect(frame: ProjectFrame, selection: ProjectSelection): Result<ProjectReselection>
  /** Resolve the ray again against confirmed detail. Ambiguous contacts retain the part only. */
  repick(frame: ProjectFrame, ray: ModelRay): Result<ModelRepick>
  save(
    revision: number,
    expected: string | undefined,
    write: (source: ProjectSource, guard: () => void) => Promise<string>,
  ): Promise<Result<string>>
  dispose(): void
}>
const sourceChange = z.strictObject({
  scope: scopeSchema,
  revision: z.int().nonnegative(),
  expectedFileRevision: z.string().min(1).optional(),
  changes: z
    .array(
      z.union([
        z.strictObject({
          op: z.literal('replace').optional(),
          path: z.string().min(1),
          beforeDigest: z.string(),
          text: z.string(),
        }),
        z.strictObject({ op: z.literal('add'), path: z.string().min(1), text: z.string() }),
        z.strictObject({ op: z.literal('remove'), path: z.string().min(1), beforeDigest: z.string() }),
      ]),
    )
    .min(1),
})
const detail = { kind: 'detail' } as const
type Draft = Readonly<{ model: ProjectEvaluation; request: number; drag: number }>
type Transition = {
  kind: ProjectChange['kind']
  next: Accepted
  preview?: Draft
  completedPreview?: ProjectEvaluation
  history?: { entries: Snapshot[]; cursor: number }
}

// The view revision belongs to the submitted artifact, never a stored source file.
function stamp(model: ProjectEvaluation, revision: number): ProjectEvaluation {
  return Object.freeze({ ...model, artifact: Object.freeze({ ...model.artifact, revision }) })
}

// Internal authoring access, never exported by the public modeling barrel. Only
// the document can reserve a write, run its own validator or replace its history.
export const projectAuthoring = new WeakMap<
  ProjectDocument,
  {
    stage(changes: readonly ProjectChangeSet[]): Promise<Result<ProjectJob>>
    preview(change: ProjectChangeSet): { source: ProjectSource; model: ProjectEvaluation }
  }
>()

function historyIssue(error: unknown, index: number, length: number) {
  const reason = asIssue(error, 'validation', 'model.project.invalid')
  return length === 1
    ? reason
    : issue(reason.code, {
        ...reason,
        path: ['history', index, ...reason.path],
        context: { ...reason.context, historyIndex: index },
      })
}

/** Open an independent project editor. Preview changes remain transient until a detailed edit commits. */
export function openModelProject(initial: ProjectPlan, options: ProjectOpen): Result<ProjectDocument> {
  return openProjectHistory([initial], options)
}

export function openProjectHistory(
  plans: readonly ProjectPlan[],
  options: ProjectOpen,
): Result<ProjectDocument> {
  const initial = plans[plans.length - 1]
  return attempt(() => {
    const scope = freeze(scopeSchema.parse(options.scope))
    const validate = options.validateCandidate
    function evaluate(
      plan: ProjectPlan,
      values: Record<string, number>,
      request: number,
      preview = false,
      previous?: ProjectEvaluation,
      source = plan.source,
    ) {
      const candidate = stamp(checked(plan.evaluate(values, preview, previous)), request)
      if (validate) checked(validate(candidate, source))
      return candidate
    }
    if (!plans.length || plans.length > 65) fail('project.limit', ['history'])
    const entries = plans.map((plan) => ({ plan, source: plan.source }))
    function initialModel(i: number) {
      const { plan, source } = entries[i]
      try {
        return evaluate(plan, source.root.values, 0)
      } catch (error) {
        throw new EngineFault(historyIssue(error, i, entries.length))
      }
    }
    for (let i = 0; i < entries.length - 1; ++i) initialModel(i)
    const source = initial.source
    let state: Accepted = Object.freeze({
      plan: initial,
      source,
      revision: 0,
      evaluation: 0,
      model: initialModel(entries.length - 1),
    })
    let history = { entries, cursor: entries.length - 1 }
    let latest = 0,
      closed = false
    let draft: Draft | undefined
    // Only the previous successful drag's tessellation. It is not a live
    // draft and confers no request, selection or publication rights.
    let warmPreview: ProjectEvaluation | undefined
    let diagnostic: EngineIssue | undefined
    let file =
      options.fileRevision === undefined
        ? undefined
        : freeze({ revision: options.fileRevision, evaluation: 0 })
    const jobs = new Set<() => void>()
    const frames = modelFrames(
      scope,
      () => closed,
      (error) => {
        if (error) diagnostic = error
      },
    )
    const save = modelWrites<ProjectSource>()
    // Tokens carry no mesh reference. A retained selection cannot pin an obsolete buffer.
    const topology = new WeakMap<object, object>()
    function topologyToken(faces: object) {
      const token = topology.get(faces) ?? {}
      topology.set(faces, token)
      return token
    }
    const selected = new WeakMap<ProjectSelection, object>()

    function ensureOpen() {
      if (closed) fail('closed', [])
    }
    function reserve() {
      ensureOpen()
      if (!Number.isSafeInteger(latest + 1)) fail('revision', [])
      latest++
      frames.abort()
      diagnostic = undefined
      return { request: latest, base: state, expected: file?.revision }
    }
    type Reserved = ReturnType<typeof reserve>
    function current({ request, base, expected }: Reserved) {
      return !closed && latest === request && base === state && expected === file?.revision
    }
    function rejected(token: Reserved, error: EngineIssue) {
      if (current(token)) {
        draft = undefined
        diagnostic = error
      }
      return err(error)
    }

    function stageCandidate(token: Reserved, candidate: Result<Transition>): ProjectJob {
      const { request } = token
      return scheduleModelJob<ProjectChange>(scope, request, jobs, {
        closed: () => closed,
        cancel() {
          if (current(token)) {
            draft = undefined
            diagnostic = undefined
            frames.abort()
          }
        },
        commit() {
          if (!current(token)) return err(issue('model.stale'))
          if (!candidate.ok) return rejected(token, candidate.error)
          const { kind, next, preview, history: nextHistory } = candidate.value
          // All fallible operations ran on the candidate. No customer or device code here.
          warmPreview = candidate.value.completedPreview
          state = next
          draft = preview
          if (nextHistory) history = nextHistory
          return ok(
            Object.freeze({ kind, request, revision: next.revision, evaluation: next.evaluation }),
          )
        },
      })
    }
    function commitCandidate(
      token: Reserved,
      snapshot: Snapshot,
      cursor?: number,
      prior: Snapshot[] = [],
    ): Transition {
      const { plan, source } = snapshot
      const { base, request } = token
      const model = evaluate(
        plan,
        source.root.values,
        request,
        false,
        previousProjectModel(base, plan),
        source,
      )
      const next = Object.freeze({
        ...snapshot,
        revision: base.revision + 1,
        evaluation: request,
        model,
      })
      const entries =
        cursor === undefined
          ? [
              ...history.entries.slice(
                Math.max(0, history.cursor - 63 + prior.length),
                history.cursor + 1,
              ),
              ...prior,
              snapshot,
            ]
          : history.entries
      return { kind: 'committed', next, history: { entries, cursor: cursor ?? entries.length - 1 } }
    }
    function restore(revision: number, offset: -1 | 1) {
      return attempt(() => {
        if (revision !== state.revision) fail('stale', ['revision'])
        const cursor = history.cursor + offset
        const snapshot = history.entries[cursor]
        if (!snapshot) fail(offset === -1 ? 'noUndo' : 'noRedo', [])
        const token = reserve()
        return checked(
          stageCandidate(
            token,
            attempt(() => commitCandidate(token, snapshot, cursor)),
          ).complete(),
        )
      })
    }

    function argument(field: string) {
      const { plan, model } = state
      if (!Object.hasOwn(plan.controls, field)) fail('argument', ['values', field])
      const control = plan.controls[field]
      const unit = control.type.split('.')[1] ?? '1'
      const addresses = new Set<string>()
      for (const [id, part] of model.parts) {
        if (part.inputs.includes(field)) {
          const path = model.addresses.get(id)
          if (!path) fail('selectionOwner', ['instances', id])
          addresses.add(JSON.stringify([state.source.root.id, path]))
        }
      }
      return { control, unit, affects: [...addresses].sort() }
    }
    function proposal(field: string, value: number): ModelRequest {
      ensureOpen()
      if (!Number.isFinite(value)) fail('argument', ['values', field])
      const { unit, affects } = argument(field)
      const { id, values } = state.source.root
      return {
        scope,
        unit: 'data',
        before: { value: values[field], unit },
        affects,
        contentId: state.plan.contentId,
        ...(file && { expectedFileRevision: file.revision }),
        edit: { document: id, call: id, field, revision: state.revision, value: { value, unit } },
      }
    }
    function prepare(raw: readonly ModelRequest[], intent: ProjectIntent): Result<ProjectJob> {
      const token = reserve()
      const { base, request } = token
      const candidate = attempt((): Transition => {
        checkTree(raw)
        if (!raw.length || raw.length > Object.keys(base.plan.controls).length) fail('argument', [])
        if (
          !['preview', 'detail'].includes(intent.kind) ||
          ((intent.kind === 'preview' || intent.drag !== undefined) &&
            (!Number.isSafeInteger(intent.drag) || !intent.drag || intent.drag < 1))
        )
          fail('argument', ['drag'])
        if (intent.kind === 'detail' && intent.drag !== undefined && draft && intent.drag !== draft.drag)
          fail('stale', ['drag'])
        const changes: Record<string, number> = {}
        for (const item of raw) {
          const req = modelRequestSchema.parse(item)
          const { field, value } = req.edit
          if (Object.hasOwn(changes, field)) fail('duplicateKey', ['values', field])
          if (
            !value ||
            typeof value !== 'object' ||
            Array.isArray(value) ||
            typeof value.value !== 'number'
          )
            fail('argument', ['values', field])
          const expected = proposal(field, value.value)
          for (const key of [
            'scope',
            'expectedFileRevision',
            'contentId',
            'before',
            'unit',
            'affects',
            'edit',
          ] as const) {
            if (!sameData(req[key], expected[key])) fail('stale', [key])
          }
          changes[field] = value.value
        }
        const values = { ...base.source.root.values, ...changes }
        if (sameData(values, base.source.root.values)) return { kind: 'unchanged', next: base }
        if (intent.kind === 'preview') {
          // The plan still verifies ownership, quality, input signatures
          // and logical costs for every batch, including a cache hit.
          const previous = draft ? (draft.drag === intent.drag ? draft.model : undefined) : warmPreview
          const model = evaluate(
            base.plan,
            values,
            request,
            true,
            previous,
            validate ? checked(setProjectValues(base.source, changes)) : base.source,
          )
          return { kind: 'preview', next: base, preview: { request, drag: intent.drag, model } }
        }
        const source = checked(setProjectValues(base.source, changes))
        return { ...commitCandidate(token, { plan: base.plan, source }), completedPreview: draft?.model }
      })
      return ok(stageCandidate(token, candidate))
    }

    function sourceFiles(input: ProjectChangeSet) {
      ensureOpen()
      checkTree(input)
      const change = sourceChange.parse(input)
      if (
        !sameData(change.scope, scope) ||
        change.revision !== state.revision ||
        change.expectedFileRevision !== file?.revision
      )
        fail('stale', ['revision'])
      const candidate = new Map(state.source.files.map((f) => [f.path, f]))
      const seen = new Set<string>()
      for (const edit of change.changes) {
        const { path } = edit
        const normalized = path.toLowerCase().normalize('NFC')
        if (seen.has(normalized)) fail('duplicateKey', ['changes', path])
        seen.add(normalized)
        const exists = Object.hasOwn(state.source.digests, path)
        if (edit.op === 'add' ? exists : !exists || state.source.digests[path] !== edit.beforeDigest)
          fail('project.conflict', ['changes', path], { file: path })
        if (edit.op === 'remove') {
          if (path === state.source.entry) fail('project.conflict', ['changes', path], { file: path })
          candidate.delete(path)
        } else candidate.set(path, { path, text: edit.text })
      }
      return { entry: state.source.entry, files: [...candidate.values()] }
    }
    // All versions are based on the same accepted document. No intermediate version
    // gets a ticket or a publication. Validate in order, retaining only plans and text.
    async function stageSources(
      inputs: readonly ProjectChangeSet[],
      eager = true,
    ): Promise<Result<ProjectJob>> {
      const start = attempt(() => {
        if (!inputs.length || inputs.length > 64) fail('project.limit', ['history'])
        const first = sourceFiles(inputs[0])
        return { token: reserve(), first }
      })
      if (!start.ok) return start
      const { token, first } = start.value
      const { base } = token
      const prior: Snapshot[] = []
      try {
        for (let i = 0; i < inputs.length; ++i) {
          const input = i === 0 ? first : sourceFiles(inputs[i])
          const source = checked(await readModelProject(input, base.source.limits))
          if (!current(token)) fail('stale', ['revision'])
          if (source.root.id !== base.source.root.id) fail('stale', ['id'])
          if (i === inputs.length - 1) {
            const candidate = attempt((): Transition => {
              if (source.digest === base.source.digest && !prior.length)
                return { kind: 'unchanged', next: base }
              const plan = checked(compileModelProject(source))
              return commitCandidate(token, { plan, source }, undefined, prior)
            })
            // Legacy stageSource reports candidate failures at complete(). A progressive
            // owner must reject invalid work before handing out a prepared job.
            if (eager && !candidate.ok) throw new EngineFault(candidate.error)
            return ok(stageCandidate(token, candidate))
          }
          const plan = checked(compileModelProject(source))
          evaluate(plan, source.root.values, token.request, false, previousProjectModel(base, plan))
          if (!current(token)) fail('stale', ['revision'])
          prior.push({ source, plan })
        }
        return fail('project.invalid', ['changes'])
      } catch (error) {
        return rejected(token, historyIssue(error, prior.length, inputs.length))
      }
    }

    const doc: ProjectDocument = {
      read: () =>
        Object.freeze({
          ...state,
          scope,
          latest,
          values: state.source.root.values,
          preview: draft?.model,
          view: frames.read()?.frame,
          file,
          diagnostic,
          canUndo: history.cursor > 0,
          canRedo: history.cursor < history.entries.length - 1,
        }),
      inspect(partId) {
        const { plan, source, model } = state
        const fields =
          partId === undefined
            ? Object.keys(plan.controls).sort(
                (a, b) =>
                  (plan.controls[a].order ?? 0) - (plan.controls[b].order ?? 0) ||
                  (a < b ? -1 : a > b ? 1 : 0),
              )
            : (model.parts.get(partId)?.inputs ?? [])
        return freeze(
          fields.map((field) => {
            const { control, unit, affects } = argument(field)
            const path = ['values', field]
            const values = draft?.model.values ?? source.root.values
            return {
              id: field,
              field,
              label: control.label,
              group: control.group,
              description: control.description,
              unit,
              value: values[field],
              step: control.step,
              ...plan.bounds(values, field),
              affects,
              path,
              source: checked(source.span(source.entry, path)),
              definition: controlSpan(source, field),
            }
          }),
        )
      },
      propose(field, value) {
        return attempt(() => proposal(field, value))
      },
      stage(batch, intent = detail) {
        return attempt(() =>
          checked(prepare(Array.isArray(batch) ? batch : [batch as ModelRequest], intent)),
        )
      },
      stageSource: (input) => stageSources([input], false),
      edit(changes, intent = detail) {
        return attempt(() => {
          ensureOpen()
          checkTree(changes)
          // A host can send the full slider state. Only changed fields need the potentially
          // large placement impact lists of a checked request. Keep one field for a no-op.
          const entries = Object.entries(changes)
          const delta = entries.filter(
            ([key, value]) =>
              !Object.hasOwn(state.source.root.values, key) || state.source.root.values[key] !== value,
          )
          const requests = (delta.length ? delta : entries.slice(0, 1)).map(([key, value]) =>
            proposal(key, value!),
          )
          return checked(checked(prepare(requests, intent)).complete())
        })
      },
      cancel() {
        if (closed) return
        for (const cancel of jobs) cancel()
        latest++
        frames.abort()
        draft = undefined
        diagnostic = undefined
      },
      undo: (revision) => restore(revision, -1),
      redo: (revision) => restore(revision, 1),
      async present({ view, device, quality, displayRevision, submit }) {
        const accepted = state,
          preview = draft,
          request = latest
        const base = preview?.model ?? accepted.model
        const level = preview ? 'preview' : 'detail'
        if (quality && quality !== level) return err(issue('model.staleDisplay', { path: ['quality'] }))
        const model = displayRevision === undefined ? base : stamp(base, displayRevision)
        return frames.present({
          view,
          device,
          quality: level,
          displayRevision: model.artifact.revision,
          evaluation: accepted.evaluation,
          revision: accepted.revision,
          draft: preview && { drag: preview.drag, request: preview.request },
          current: () => state === accepted && draft === preview && request === latest,
          submit: (signal) => submit(model, signal),
          accepts: (a) => a.instances === model.artifact.instances && a.meshes === model.artifact.meshes,
        })
      },
      invalidate: frames.invalidate,
      retain: frames.retain,
      locate(instance, triangle) {
        return attempt(() => {
          ensureOpen()
          return locateProjectOutput(state.source, draft?.model ?? state.model, instance, triangle)
        })
      },
      pick(frame, hit) {
        return attempt(() => {
          ensureOpen()
          const shown = frames.read()
          if (
            !shown ||
            !sameData(frame, shown.frame) ||
            frame.evaluation !== state.evaluation ||
            frame.revision !== state.revision ||
            frame.request !== draft?.request ||
            frame.drag !== draft?.drag
          )
            fail('staleDisplay', ['frame'])
          const picked = checked(pickModelFace(shown.artifact, hit))
          const target = draft?.model ?? state.model
          const owner = target.artifact.instances.find((i) => i.id === hit.instance)
          const address = target.addresses.get(hit.instance)
          if (
            !owner ||
            !address ||
            picked.part !== owner.part ||
            !sameData(owner.mesh.faces[hit.triangle], picked.face)
          )
            fail('selectionOwner', ['instance'])
          const selection = freeze({
            ...picked,
            instance: hit.instance,
            triangle: hit.triangle,
            location: locateProjectOutput(state.source, target, hit.instance, hit.triangle),
            address: address.slice(),
            element: projectElement(owner.mesh, hit.triangle),
            preview: !!draft,
          })
          selected.set(selection, topologyToken(owner.mesh.faces))
          return selection
        })
      },
      reselect(frame, selection) {
        return attempt((): ProjectReselection => {
          ensureOpen()
          const token = selected.get(selection)
          if (!token) fail('selectionOwner', ['selection'])
          const shown = frames.read()
          if (
            !shown ||
            draft ||
            frame.quality !== 'detail' ||
            frame.evaluation !== state.evaluation ||
            !sameData(shown.frame, frame)
          )
            fail('staleDisplay', ['frame'])
          const owner = state.model.artifact.instances.find((item) =>
            sameData(state.model.addresses.get(item.id), selection.address),
          )
          if (!owner) fail('selectionOwner', ['instance'])
          const { triangle } = selection
          if (
            selection.preview ||
            token !== topologyToken(owner.mesh.faces) ||
            !sameData(owner.mesh.faces[triangle], selection.face)
          )
            return {
              kind: 'part',
              part: owner.part,
              instance: owner.id,
              reason: selection.preview ? 'preview' : 'topology',
            }
          return {
            kind: 'face',
            selection: checked(
              doc.pick(frame, { instance: owner.id, revision: frame.displayRevision, triangle }),
            ),
          }
        })
      },
      repick(frame, ray) {
        return attempt(() => {
          ensureOpen()
          const shown = frames.read()
          if (
            !shown ||
            draft ||
            frame.quality !== 'detail' ||
            frame.evaluation !== state.evaluation ||
            !sameData(frame, shown.frame)
          )
            fail('staleDisplay', ['frame'])
          const repicked = checked(repickModelFace(shown.artifact, ray))
          if (!state.model.addresses.has(repicked.instance)) fail('selectionOwner', ['instance'])
          return repicked
        })
      },
      async save(revision, expected, write) {
        const base = state
        const guard = () => {
          ensureOpen()
          if (base !== state || revision !== base.revision || file?.revision !== expected)
            fail('stale', ['revision'])
        }
        const result = await save(base.source, guard, write, (receipt) => {
          if (!closed) file = freeze({ revision: receipt, evaluation: base.evaluation })
        })
        if (!result.ok && !closed && state === base && result.error.code !== 'revision.busy')
          diagnostic = result.error
        return result
      },
      dispose() {
        if (closed) return
        closed = true
        for (const cancel of jobs) cancel()
        draft = warmPreview = undefined
        history = { entries: [], cursor: 0 }
        frames.dispose()
      },
    }
    projectAuthoring.set(doc, {
      stage: stageSources,
      preview(change) {
        const source = checked(readModelProjectSync(sourceFiles(change), state.source.limits))
        if (source.root.id !== state.source.root.id) fail('stale', ['id'])
        const plan = checked(compileModelProject(source))
        return { source, model: evaluate(plan, source.root.values, latest, true) }
      },
    })
    return Object.freeze(doc)
  })
}
