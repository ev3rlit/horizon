/** Model-document adapter for the shared progressive compiler and runner. */
import type { Batch, Binding, Domain, Receipt } from '../progressive/types.js'
import { attempt, asIssue, err, ok, type EngineIssue, type Result } from '../result.js'
import { checked, fail, located } from './source.js'
import {
  extendModelAssembly,
  modelAssemblySource,
  type ModelAssembly,
  type ModelInsertion,
  type ModelGroupPart,
} from './assembly-source.js'
import { modelPartSchema, projectAlias } from './project-schema.js'
import {
  openProjectHistory,
  projectAuthoring,
  type ProjectDocument,
  type ProjectOpen,
  type ProjectState,
} from './project-document.js'
import { readModelProjectSync, type ProjectSource } from './project-source.js'
import { compileModelProject, type ProjectEvaluation } from './project-plan.js'

export const modelParts: Domain<ModelGroupPart> = Object.freeze({
  id: 'modelParts',
  schema: modelPartSchema,
  reads: ['project', 'module'],
  writes: ['functions', 'groups', 'lock'],
  effects: ['project.history'],
  revise: true,
  deferPreview({ code, phase, path, context }: EngineIssue) {
    if (code !== 'model.project.reference' || phase !== 'compile') return false
    // Workshop calls report [module, name]. The declarative emitter reports the
    // exact call site plus its unresolved name. Aliases, fields and roles never wait.
    if (path.at(-1) === 'call' && typeof context.name === 'string') return true
    return (
      path.length === 2 &&
      typeof path[0] === 'string' &&
      path[0].endsWith('.json') &&
      projectAlias.safeParse(path[1]).success
    )
  },
  validateSequence(items: readonly ModelGroupPart[]) {
    return attempt(() => {
      const seen = new Set<string>()
      for (const [index, { id }] of items.entries()) {
        if (seen.has(id)) fail('project.conflict', ['items', index, 'id'], { id })
        seen.add(id)
      }
    })
  },
})

export type ModelPartsHost = ProjectOpen & {
  readonly assembly?: ModelAssembly
  get(): ProjectDocument | undefined
  install(doc: ProjectDocument): void
}
export type ModelPartsPreview = { readonly source: ProjectSource; readonly model: ProjectEvaluation }
type State = {
  readonly revision: number | null
  readonly generation: number
  readonly digest?: string
  readonly file?: string
}
type Work = { commit(): Result<Receipt>; discard(): void }

// Keep the original batch and one complete variant per user edit. A variant is
// always derived from the same immutable base, never from a display candidate.
function versions(batch: Batch<ModelGroupPart>, limit: number) {
  if (batch.revisions.length > limit) fail('project.limit', ['history'], { limit })
  const items = batch.initial.map((e) => e.item)
  const indices = new Map(batch.initial.map((e, i) => [e.key, i]))
  const states = [items.slice()]
  for (const [index, { edits }] of batch.revisions.entries()) {
    for (const { key, item } of edits) {
      const i = indices.get(key)
      if (i === undefined || items[i].id !== item.id)
        fail('project.reference', ['revisions', index, 'edits'])
      items[i] = item
    }
    states.push(items.slice())
  }
  return states
}

/** Bind to an existing document or an empty, generation-scoped document slot.
 * The slot installs its first project only after all versions are validated. */
export function bindModelParts(
  target: ProjectDocument | ModelPartsHost,
  options: ModelInsertion = {},
): Binding<ModelGroupPart, State, object, ModelPartsPreview> {
  const host = 'get' in target ? target : undefined
  const get = () => ('get' in target ? target.get() : target)
  const insertion = {
    alias: options.alias ?? host?.assembly?.alias,
    firstSectionSize: options.firstSectionSize ?? host?.assembly?.firstSectionSize,
  }
  const jobs = new WeakMap<object, Work>()
  function active(doc: ProjectDocument, base: State) {
    const state = doc.read()
    if (
      state.scope.generation !== base.generation ||
      state.revision !== base.revision ||
      state.source.digest !== base.digest ||
      state.file?.revision !== base.file
    )
      fail('stale', ['revision'])
    return state
  }
  function extend(state: ProjectState, items: readonly ModelGroupPart[]) {
    return {
      scope: state.scope,
      revision: state.revision,
      ...(state.file && { expectedFileRevision: state.file.revision }),
      ...extendModelAssembly(state.source, items, insertion),
    }
  }
  function start(base: State, items: readonly ModelGroupPart[]) {
    if (
      base.revision !== null ||
      !host?.assembly ||
      host.scope.generation !== base.generation ||
      host.assembly.root.id !== host.scope.id
    )
      fail('stale', ['assembly'])
    const source = checked(readModelProjectSync(modelAssemblySource(host.assembly, items)))
    return checked(compileModelProject(source))
  }
  function register(work: Work) {
    const token = Object.freeze({})
    jobs.set(token, work)
    return ok(token)
  }
  return {
    domain: modelParts.id,
    read() {
      const state = get()?.read()
      return state
        ? {
            revision: state.revision,
            generation: state.scope.generation,
            digest: state.source.digest,
            ...(state.file && { file: state.file.revision }),
          }
        : { revision: null, generation: host!.scope.generation }
    },
    async preview(base, items) {
      return attempt(() => {
        const doc = get()
        if (doc) {
          const editor = projectAuthoring.get(doc)
          if (!editor) fail('project.invalid', [])
          return editor.preview(extend(active(doc, base), items))
        }
        const plan = start(base, items)
        const model = checked(plan.evaluate(plan.source.root.values, true))
        if (host?.validateCandidate) checked(host.validateCandidate(model, plan.source))
        return { source: plan.source, model }
      })
    },
    async prepare(base, batch) {
      try {
        const doc = get()
        const variants = versions(batch, doc ? 63 : 64)
        if (!doc) {
          if (!host) fail('closed', [])
          const plans = variants.map((items, i) => located(['history', i], () => start(base, items)))
          const initial = checked(openProjectHistory(plans, host))
          return register({
            discard: () => initial.dispose(),
            commit: () =>
              attempt(() => {
                if (get() || host.scope.generation !== base.generation) {
                  initial.dispose()
                  fail('stale', ['revision'])
                }
                host.install(initial)
                return { kind: 'committed', revision: 0, historyAdded: plans.length - 1, changed: ['/'] }
              }),
          })
        }
        const state = active(doc, base)
        const editor = projectAuthoring.get(doc)
        if (!editor) fail('project.invalid', [])
        const changes = variants.map((items, i) => located(['history', i], () => extend(state, items)))
        const job = checked(await editor.stage(changes))
        return register({
          discard: () => job.cancel(),
          commit: () =>
            attempt(() => {
              if (get() !== doc) {
                job.cancel()
                fail('stale', ['revision'])
              }
              const result = checked(job.complete())
              return {
                kind: 'committed',
                revision: result.revision,
                historyAdded: variants.length,
                changed: ['/source'],
              }
            }),
        })
      } catch (error) {
        return err(asIssue(error, 'validation', 'model.project.invalid'))
      }
    },
    commit(token) {
      const job = jobs.get(token)
      if (!job) return attempt(() => fail('stale', ['job']))
      jobs.delete(token)
      return job.commit()
    },
    discard(token) {
      const job = jobs.get(token)
      jobs.delete(token)
      job?.discard()
    },
  }
}
