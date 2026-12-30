/** Live adapters for model and widget documents. Host authority stays outside the declarations. */
import { z } from 'zod'
import { validateGrowth } from '../../../../examples/procedural-modeling/castella/presentation'
import { firstWidthEdit, presentationFields } from './presentation'
import { EngineFault, err, issue, ok, type Result } from 'everlight-engine/result'
import { ui, presentation } from 'everlight-engine/ui'
import {
  bindUIProposals,
  editDocument,
  uiProposals,
  type Bundle,
  type Proposal,
  type ViewPreparation,
} from 'everlight-engine/ui/authoring'
import { progressHost } from '../../../engine/src/live/progress'
import { bindModelParts, modelParts } from '../../../engine/src/modeling/assembly-binding'
import { modelAssemblySchema } from '../../../engine/src/modeling/assembly-source'
import { catalog, segmented } from '../../../../examples/interface-v3/fleet'
import { publish } from '../../../../examples/interface-v3/publish'
import { restoreWidgetDocument, widgetDocument } from '../panels/widget-document'
import { fail, type LiveOwner, type LiveParams } from '../../../engine/src/live/schema'
import { openModelProject, type ProjectDocument } from '../../../engine/src/modeling/project-document'
import { compileModelProject, type ProjectEvaluation } from '../../../engine/src/modeling/project-plan'
import {
  packModelProject,
  readModelProjectSync,
  type ProjectFile,
} from '../../../engine/src/modeling/project-source'

function unwrap<T>(result: Result<T>) {
  if (!result.ok) throw new EngineFault(result.error)
  return result.value
}

const version = z.int().nonnegative()
const report = z.strictObject({
  kind: z.literal('display'),
  view: z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/),
  revision: version.nullable(),
  inputVersion: version,
  previewId: z.string().min(1).optional(),
  device: version,
  frame: version,
  phase: z.enum(['confirmed', 'failed', 'closed']),
  adapter: z.string().max(160).optional(),
  message: z.string().max(256).optional(),
})

/** A failed output does not revoke an edit. Ignore stale device acknowledgements. */
function outputs() {
  const views = new Map<string, z.infer<typeof report>>()
  const writers = new Map<string, string>()
  return {
    read: () => [...views.values()],
    disconnect(writer: string) {
      let removed = false
      for (const [id, owner] of writers) {
        if (owner !== writer) continue
        writers.delete(id)
        views.delete(id)
        removed = true
      }
      return removed
    },
    report(
      raw: unknown,
      revision: number | null,
      inputVersion: number,
      writer: string,
      previewId?: string,
    ) {
      const next = report.parse(raw)
      const prior = views.get(next.view)
      if (prior && writers.get(next.view) !== writer) fail('denied')
      if (next.inputVersion > inputVersion || (next.revision ?? -1) > (revision ?? -1)) fail('stale')
      if (
        next.previewId !== undefined &&
        (next.previewId !== previewId ||
          next.inputVersion !== inputVersion ||
          next.revision !== revision)
      )
        return { changed: [] }
      if (previewId && prior?.previewId === previewId && !next.previewId && next.phase !== 'closed')
        return { changed: [] }
      if (
        prior &&
        (next.device < prior.device ||
          next.inputVersion < prior.inputVersion ||
          (next.device === prior.device && next.frame <= prior.frame))
      )
        return { changed: [] }
      if (next.phase === 'closed') {
        views.delete(next.view)
        writers.delete(next.view)
      } else {
        if (!prior && views.size >= 32) fail('busy')
        views.set(next.view, next)
        writers.set(next.view, writer)
      }
      return { changed: ['/views/' + next.view] }
    },
  }
}

const valuesSchema = z.record(z.string(), z.number()).refine((x) => Object.keys(x).length > 0)
const changesSchema = z.strictObject({ changes: z.array(z.unknown()).min(1) })
const opened = z.strictObject({
  entry: z.string(),
  files: z.array(z.strictObject({ path: z.string(), text: z.string() })),
})
type ModelOptions = {
  id?: string
  open?: { entry: string; files: readonly ProjectFile[] }
  validateCandidate?: (model: ProjectEvaluation) => Result<void>
}

/** The TALUS review protects the evaluated wheel placement and cab, including indirect edits. */
export function preserveCab(model: ProjectEvaluation) {
  const { dimensions: d, values, artifact } = model
  const zAt = (id: string) => {
    const part = artifact.instances.find((i) => i.id === id)
    return part && Math.round(part.matrix[11] * 1000)
  }
  if (
    d.cabEnd !== 960 ||
    values.cabLength !== 2210 ||
    zAt('wheel_rubberFrontR') !== -1650 ||
    zAt('wheel_rubberRearR') !== values.bedLength + 170 ||
    d.rear !== values.bedLength + 170
  )
    return err(issue('model.preserve', { path: ['dimensions'] }))
  return ok(undefined)
}

/** Adapt one open model. Open, structural changes and field edits all use the project's own history. */
export function createLiveModel(options: ModelOptions = {}) {
  const id = options.id ?? 'talus',
    view = outputs()
  let document: ProjectDocument | undefined
  let closed = false
  const validateCandidate =
    id === 'castella'
      ? (model: ProjectEvaluation) => {
          const result = validateGrowth(model)
          return result.ok && options.validateCandidate ? options.validateCandidate(model) : result
        }
      : (options.validateCandidate ?? (id === 'talus' ? preserveCab : undefined))
  const progress = progressHost(
    modelParts,
    (start, generation) => {
      if ((start.assembly === undefined) !== !!document) fail('conflict')
      const assembly =
        start.assembly === undefined ? undefined : modelAssemblySchema.parse(start.assembly)
      if (assembly && assembly.root.id !== id) fail('target')
      if (assembly && start.alias !== undefined && assembly.alias !== start.alias) fail('conflict')
      return bindModelParts(
        {
          scope: { id, generation },
          validateCandidate,
          assembly,
          get: () => document,
          install(doc) {
            document = doc
          },
        },
        { alias: start.alias, firstSectionSize: start.firstSectionSize },
      )
    },
    ({ source, model }) => ({
      entry: source.entry,
      files: source.files,
      digest: source.digest,
      digests: source.digests,
      placements: model.artifact.instances.length,
    }),
  )
  function open(input: unknown, generation: number) {
    const source = unwrap(readModelProjectSync(opened.parse(input)))
    if (source.root.id !== id) fail('target')
    document = unwrap(
      openModelProject(unwrap(compileModelProject(source)), {
        scope: { id, generation },
        validateCandidate,
      }),
    )
  }
  if (options.open) open({ entry: options.open.entry, files: options.open.files }, 1)
  function get() {
    if (closed || !document) fail('closed')
    return document
  }
  function snapshot() {
    if (closed) fail('closed')
    if (!document) return { revision: null, inputVersion: 0, views: view.read() }
    const { revision, values, source, model, canUndo, canRedo } = document.read()
    const placements = model.artifact.instances
    const bars = placements.filter((i) => model.parts.get(i.id)?.id === 'bedBars')
    return {
      revision,
      values,
      digest: source.digest,
      inputVersion: revision + 1,
      canUndo,
      canRedo,
      views: view.read(),
      groups: source.root.groups.map(({ id, title }) => ({ id, title })),
      placements: placements.length,
      observed:
        id !== 'talus'
          ? { dimensions: model.dimensions }
          : {
              rear: model.dimensions.rear,
              cabEnd: model.dimensions.cabEnd,
              bars: bars.map((i) => ({ id: i.id, z: Math.round(i.matrix[11] * 1000), mesh: i.mesh.id })),
            },
    }
  }
  return {
    kind: 'model',
    id,
    capabilities: {
      apply: ['open', 'values', 'source', 'history', 'progress'],
      progressive: progress.capabilities,
      format: 'model.package',
    },
    observe() {
      const state = progress.observe()
      return { ...snapshot(), ...(state && { progress: state }) }
    },
    query({ source, query }: LiveParams, writer?: string) {
      if (closed) fail('closed')
      if (query?.progress) return { ...progress.query(query, writer) }
      const doc = get(),
        { source: src, revision } = doc.read()
      if (source === true) return { revision, entry: src.entry, files: src.files, digests: src.digests }
      if (source) {
        const file = src.files.find((f) => f.path === source.path)
        if (!file) fail('path')
        return { revision, ...file, digest: src.digests[file.path] }
      }
      if (typeof query?.instance === 'string') {
        const { fields, cause } = presentationFields(doc, query.instance)
        return {
          revision,
          location:
            id === 'castella' && ['throat_coat', 'throat_down_coat'].includes(query.instance)
              ? undefined
              : unwrap(doc.locate(query.instance)),
          fields,
          cause,
        }
      }
      fail('query')
    },
    async apply(params: LiveParams, canCommit: () => void = () => {}) {
      if (closed) fail('closed')
      const before = document?.read().revision ?? null
      if (params.baseRevision !== before) fail('stale')
      if ('progress' in params) return progress.apply(params, canCommit)
      if ('open' in params) {
        if (document || progress.active()) fail('conflict')
        open(params.open, params.target.generation)
        return { changed: ['/'] }
      }
      const doc = get()
      let changed: string[]
      if (id === 'castella' && 'values' in params) {
        const source = firstWidthEdit(doc, valuesSchema.parse(params.values))
        if (source) {
          const { values, ...request } = params
          params = { ...request, source }
        }
      }
      if (params.history === 'undo' || params.history === 'redo') {
        unwrap(params.history === 'undo' ? doc.undo(params.baseRevision) : doc.redo(params.baseRevision))
        changed = ['/']
      } else if ('values' in params) {
        const values = valuesSchema.parse(params.values)
        const previous = doc.read().values
        unwrap(doc.edit(values))
        changed = Object.keys(values)
          .filter((k) => previous[k] !== values[k])
          .map((k) => '/values/' + k)
      } else if ('source' in params) {
        changesSchema.parse(params.source)
        const { scope, revision, file } = doc.read()
        const job = unwrap(
          await doc.stageSource({
            scope,
            revision,
            ...(file ? { expectedFileRevision: file.revision } : {}),
            changes: params.source.changes,
          }),
        )
        if (closed) {
          job.cancel()
          fail('closed')
        }
        try {
          canCommit()
        } catch (error) {
          job.cancel()
          throw error
        }
        unwrap(job.complete())
        changed = ['/source']
      } else fail('operation')
      const { model, revision } = doc.read()
      if (revision !== before) {
        progress.invalidate(params.history ? 'history' : 'edit')
        if (!params.history) await progress.refresh()
      }
      return { changed: revision === before ? [] : changed, rebuilt: model.rebuilt.length }
    },
    disconnect(writer: string) {
      const removed = progress.disconnect(writer)
      return view.disconnect(writer) || removed
    },
    execute({ operation, changeId }: LiveParams) {
      const state = snapshot()
      return view.report(
        operation,
        state.revision,
        state.inputVersion,
        changeId.writer,
        progress.observe()?.previewId,
      )
    },
    source() {
      return unwrap(packModelProject(get().read().source))
    },
    close() {
      if (!closed) {
        closed = true
        progress.close()
        document?.dispose()
      }
    },
  } satisfies LiveOwner
}

const comparisonPath = ['body', 'children', 'comparison', 'inputs', 'b']
const allowed = (p: Proposal) =>
  p.scope === 'definition' &&
  p.path.length === comparisonPath.length &&
  p.path.every((k, i) => k === comparisonPath[i])
const inputs = (selected: number) => {
  const amount = (current: number) => ({ current, max: 100, unit: 'durability' })
  return { pinned: amount(75), current: amount(10), selected: amount(selected) }
}
const input = z.strictObject({
  kind: z.literal('input'),
  id: z.literal('selected'),
  value: z.number().min(0).max(100),
})
const binding = z.strictObject({
  path: z.array(z.string()),
  scope: z.literal('definition'),
  before: z.json(),
  after: z.json(),
})

/** Open an authored comparison, retaining the provider lock and no viewer or runtime inputs in its bundle. */
export function createLiveUI(
  id = 'paired',
  saved?: Bundle,
  views: Record<string, ViewPreparation> = {},
) {
  const packaged = publish({ ...catalog, consumer: [segmented] }, segmented)
  const lock = {
    catalog: packaged.catalog,
    releases: Object.fromEntries(Object.entries(packaged.manifest).map(([k, m]) => [k, m.version])),
  }
  const paired = lock.catalog.garage.find((d) => d.id === 'paired')!
  const draft = unwrap(editDocument(paired, { catalog: lock.catalog, allowed }))
  unwrap(
    draft.apply({
      commandId: 'initial',
      document: paired.id,
      baseRevision: 0,
      scope: 'definition',
      path: comparisonPath,
      before: ui.input('selected'),
      after: ui.input('current'),
    }),
  )
  const doc = saved
    ? restoreWidgetDocument(saved, { lock, allowed })
    : widgetDocument(draft.read().source, { lock, allowed })
  const detach = Object.entries(views).map(([name, prepare]) => doc.follow(name, prepare))
  let selected = 40,
    sampleVersion = 0,
    closed = false
  const progress = progressHost(uiProposals, (start, _generation, guard) => {
    if (
      start.assembly !== undefined ||
      start.alias !== undefined ||
      start.firstSectionSize !== undefined
    )
      fail('invalid')
    return bindUIProposals(doc, guard)
  })
  const sample = presentation(inputs(selected))
  const widget = doc.open(sample, 400, 200),
    view = outputs()
  function check() {
    if (closed) fail('closed')
  }
  function apply(
    params: LiveParams & { progress: unknown },
    canCommit?: () => void,
  ): ReturnType<typeof progress.apply>
  function apply(
    params: LiveParams,
    canCommit?: () => void,
  ): { changed: string[]; failedViews: string[] }
  function apply(params: LiveParams, canCommit: () => void = () => {}) {
    check()
    const { revision, source } = doc.read()
    if (revision !== params.baseRevision) fail('stale')
    if ('progress' in params) return progress.apply(params, canCommit)
    const commandId = JSON.stringify([
      params.target.generation,
      params.changeId.writer,
      params.changeId.sequence,
    ])
    const receipt = unwrap(
      params.history === 'undo'
        ? doc.undo(commandId)
        : params.history === 'redo'
          ? doc.redo(commandId)
          : doc.apply({
              ...binding.parse(params.proposal),
              commandId,
              document: source.id,
              baseRevision: revision,
            }),
    )
    progress.invalidate(params.history ? 'history' : 'edit')
    return { changed: ['/' + comparisonPath.join('/')], failedViews: receipt.failedViews }
  }
  return {
    kind: 'ui',
    id,
    capabilities: {
      apply: ['proposal', 'history', 'progress'],
      progressive: progress.capabilities,
      input: ['selected'],
      format: 'ui.package',
    },
    observe() {
      check()
      const { frame } = widget.read()
      const state = progress.observe()
      return {
        ...(state && { progress: state }),
        revision: doc.read().revision,
        selected,
        inputVersion: doc.read().revision + sampleVersion,
        views: view.read(),
        meters: frame.items.filter((i) => i.role === 'meter').map((i) => i.value),
      }
    },
    query({ source, query }: LiveParams, writer?: string) {
      check()
      if (query?.progress) return { ...progress.query(query, writer) }
      if (source !== true) fail('query')
      const { revision, source: definition } = doc.read()
      return { revision, definition }
    },
    apply,
    disconnect(writer: string) {
      const removed = progress.disconnect(writer)
      return view.disconnect(writer) || removed
    },
    execute({ operation, changeId }: LiveParams) {
      check()
      if (operation.kind === 'display')
        return view.report(
          operation,
          doc.read().revision,
          doc.read().revision + sampleVersion,
          changeId.writer,
        )
      const { value } = input.parse(operation)
      if (selected === value) return { changed: [] }
      sample.publish(inputs(value))
      selected = value
      sampleVersion++
      progress.invalidate('edit')
      return { changed: ['/inputs/selected'] }
    },
    source() {
      check()
      return doc.save()
    },
    close() {
      if (!closed) {
        closed = true
        progress.close()
        for (const release of detach) release()
        widget.dispose()
      }
    },
  } satisfies LiveOwner
}
