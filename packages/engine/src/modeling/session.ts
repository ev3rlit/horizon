import { checkTree } from '../declarations.js'
import { compileExecution, type ExecutionPlan } from '../execution/index.js'
import { EngineFault, attempt, ok, type Result } from '../result.js'
import { editModelSource, openModelSource, type EvaluatedModel, type ModelEdit } from './evaluate.js'
import { checked, fail, workshop, type ModelDefinitions, type ModelSource } from './source.js'

function schedule() {
  return checked(
    compileExecution(
      {
        version: 1,
        sources: { edit: { clock: 'author', contract: 'model.edit' } },
        maps: {},
        root: {
          kind: 'group',
          id: 'model',
          pause: 'inherit',
          inputs: { edit: { port: 'edit' } },
          outputs: {},
          children: [
            {
              kind: 'unit',
              id: 'evaluate',
              work: 'apply',
              clock: 'author',
              when: { kind: 'change', from: { port: 'edit' } },
              reads: {},
            },
          ],
        },
      },
      {
        contracts: { 'model.edit': 'value' },
        work: { apply: { executor: 'cpu', inputs: {}, outputs: {}, writes: ['source'], effects: [] } },
      },
    ),
  )
}
let plan: ExecutionPlan | undefined
export type ModelSession = Readonly<{
  read(): EvaluatedModel
  edit(change: ModelEdit): Result<EvaluatedModel>
  undo(revision: number): Result<EvaluatedModel>
  dispose(): void
}>

/** Open an isolated synchronous editing session. Undo restores the preceding successful
 * source as a fresh revision. Rejected attempts never advance the published revision. */
export function openModelSession(
  source: unknown,
  definitions: ModelDefinitions = workshop,
  generation = 0,
): Result<ModelSession> {
  return attempt(() => {
    let current = checked(openModelSource(source, definitions))
    const scope = { id: current.plan.source.id, generation }
    let previous: ModelSource | undefined
    let serial = 0
    let candidate: Result<EvaluatedModel> | undefined
    let active: { base: EvaluatedModel; apply: () => Result<EvaluatedModel> } | undefined
    const session = checked(
      (plan ??= schedule()).open({
        scope,
        sources: { edit: { scope, source: ['edit'] } },
        initial: {},
        authorize: () => ok({ source: scope.id }),
        prepare(job) {
          if (!active || job.cause?.revision !== serial || job.seq !== serial)
            fail('stale', ['revision'])
          candidate = attempt(() => checked(active!.apply()))
          return { status: 'ready', outputs: [] }
        },
        commit([job]) {
          if (!candidate || active?.base !== current || job.seq !== serial) fail('stale', ['revision'])
          // Invalid geometry is a completed edit request with a diagnostic. Failing
          // the clock itself would prevent the next correction from being accepted.
          if (candidate.ok) {
            previous = current.plan.source
            current = candidate.value
          }
          return { status: 'committed', warnings: [] }
        },
        discard() {
          candidate = undefined
        },
      }),
    )
    function submit(revision: number, apply: () => Result<EvaluatedModel>) {
      return attempt(() => {
        if (active) fail('busy', [])
        if (revision !== current.plan.revision) fail('stale', ['revision'])
        active = { base: current, apply }
        const seq = ++serial
        try {
          const next = checked(
            session.advance({
              scope,
              seq,
              clock: 'author',
              through: seq,
              cuts: {},
              inputs: [{ scope, source: ['edit'], clock: 'author', revision: seq, at: seq }],
            }),
          )
          const receipt = next.notices[0]?.receipt
          if (receipt?.status === 'failed') throw new EngineFault(receipt.error)
          if (!receipt || !candidate) fail('unpublished', [])
          return checked(candidate)
        } finally {
          active = undefined
          candidate = undefined
        }
      })
    }
    return Object.freeze({
      read: () => current,
      edit(change: ModelEdit) {
        return attempt(() => {
          checkTree(change)
          const request = structuredClone(change)
          return checked(submit(request.revision, () => editModelSource(current, request, definitions)))
        })
      },
      undo(revision: number) {
        return submit(revision, () =>
          previous ? openModelSource(previous, definitions, revision + 1) : fail('noUndo', []),
        )
      },
      dispose() {
        session.dispose()
        previous = undefined
      },
    })
  })
}
