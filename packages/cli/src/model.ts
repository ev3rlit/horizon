import {
  editProject,
  inspectProject,
  isProject,
  packProject,
  projectInfo,
  projectArgument,
} from './model-project.js'
import { z } from 'zod'
import {
  inspectModel,
  inspectModelArguments,
  modelRequestSchema,
  modelWorkshop,
  openModelDocument,
  proposeModelEdit,
  type ModelAssets,
} from '../../engine/src/modeling/index.js'
import { readFile } from './contracts.js'
import { modelSummarySchema } from './core.js'
import { sourceSpan } from './declaration-edits.js'
import { documents, edit, encode, expectRevision, revisionedSource } from './documents.js'
import { auxiliarySource, readOperand } from './input.js'
import { checkCancelled, inputFile, reject, text, unwrap, type Environment } from './protocol.js'
import { operation, type Resource } from './registry.js'

const file = text.describe('Project-relative model source, project or package')
const assets = text.describe('Explicitly approved local shape, rig and weight bundle').optional()
const fields = z.strictObject({ file, assets })
const report = z.strictObject({
  file,
  revision: z.string(),
  contentId: z.string(),
  scope: modelRequestSchema.shape.scope,
  model: z.union([modelSummarySchema, projectInfo]),
})
const argument = z.strictObject({
  call: text,
  field: text,
  before: z.json(),
  unit: modelRequestSchema.shape.unit,
  affects: z.array(z.string()),
  upstream: z.string().optional(),
  source: sourceSpan,
})
async function read(
  env: Environment,
  args: z.infer<typeof fields>,
  input: Awaited<ReturnType<typeof revisionedSource>>,
) {
  const approved = args.assets ? await auxiliarySource(env, args.assets, 'assets') : undefined
  const definitions = modelWorkshop(input.value)
  // Each invocation opens a fresh copy, pinned by the content revision of this exact file.
  const scope = { id: args.file, generation: 0 }
  const doc = input.interpret((source) =>
    unwrap(
      openModelDocument(source, {
        scope,
        definitions,
        fileRevision: input.revision,
        assets: approved?.value as ModelAssets | undefined,
      }),
    ),
  )
  return { input, doc, scope, contentId: definitions.contentId, file: args.file }
}

export const modelResource: Resource = {
  kind: 'model',
  summary: 'Inspect authored model arguments and commit a checked edit batch to JSON or YAML',
  schemas: { 'model-request': modelRequestSchema },
  operations: [
    packProject,
    operation({
      ...readFile,
      verb: 'inspect',
      summary: 'Show the source, units and affected placements for editable model arguments',
      args: fields.extend({ part: text.optional() }),
      result: report.extend({ arguments: z.array(z.union([argument, projectArgument])) }),
      async run({ env }, args) {
        const input = await revisionedSource(env, args.file)
        if (isProject(input.value)) {
          if (args.assets)
            reject(
              'model.project.external',
              ['arguments', 'assets'],
              '휴대 가능한 프로젝트는 외부 자산을 읽지 않습니다.',
            )
          return inspectProject(env, args, input.revision)
        }
        const { doc, scope, contentId, file } = await read(env, args, input)
        try {
          const { model } = doc.read()
          if (args.part !== undefined && !model.parts.some((p) => p.id === args.part))
            reject('model.selectionOwner', ['arguments', 'part'], '부품 ID를 확인하세요.')
          const entries = inspectModelArguments(model, args.part)
          return {
            scope,
            file,
            contentId,
            revision: input.revision,
            model: inspectModel(model),
            arguments: entries.map(({ path, ...item }) => ({
              ...item,
              source: unwrap(input.span(path)),
            })),
          }
        } finally {
          doc.dispose()
        }
      },
    }),
    operation({
      ...edit,
      verb: 'edit',
      summary: 'Preview a model edit with --dry-run, then commit against --expected-revision',
      args: fields.extend({
        call: text.optional(),
        field: text.optional(),
        value: z.json().describe('Replacement value as JSON').optional(),
        with: inputFile('Single model request or atomic array of requests (- for stdin)').optional(),
        dryRun: z.boolean().optional(),
      }),
      conditions: [
        {
          when: 'with',
          then: { exclude: ['call', 'field', 'value'] },
          otherwise: { require: ['call', 'field', 'value'] },
        },
      ],
      result: report.extend({
        dryRun: z.boolean(),
        nextRevision: z.string(),
        savedRevision: z.string().optional(),
        requests: z.array(modelRequestSchema),
        locations: z.array(sourceSpan),
        versions: z.strictObject({ draft: z.int(), evaluation: z.int(), view: z.null(), file: z.int() }),
      }),
      async run({ env, command }, args) {
        const input = await revisionedSource(env, args.file)
        if (isProject(input.value)) {
          if (args.assets)
            reject(
              'model.project.external',
              ['arguments', 'assets'],
              '휴대 가능한 프로젝트는 외부 자산을 읽지 않습니다.',
            )
          return editProject(env, args, input.revision, command.context.expectedRevision)
        }
        const { doc, scope, contentId, file } = await read(env, args, input)
        try {
          const dryRun = !!args.dryRun
          expectRevision(command.context.expectedRevision, input.revision, !dryRun)
          const { model } = doc.read()
          const storage = documents(env)
          const operand = args.with ? await readOperand(env, args.with, 'with') : undefined
          const requests = operand
            ? operand.interpret((raw) =>
                z
                  .array(modelRequestSchema)
                  .min(1)
                  .max(1024)
                  .parse(Array.isArray(raw) ? raw : [raw]),
              )
            : input.interpret(() => {
                const field = inspectModelArguments(model).find(
                  (entry) => entry.call === args.call && entry.field === args.field,
                )
                if (!field)
                  reject(
                    'model.argument',
                    ['program', 'compose'],
                    '편집 가능한 호출과 인수 이름을 확인하세요.',
                  )
                return [proposeModelEdit(model.plan, scope, field, args.value!, input.revision)]
              })
          const change = input.interpret(() => unwrap(unwrap(doc.stage(requests)).complete()))
          const locations = change.edits.map((item) => unwrap(input.span(item.path)))
          const next = encode(file, change.model.plan.source)
          const nextRevision = storage.revision(next)
          const summary = inspectModel(change.model)
          checkCancelled(env.signal)
          if (dryRun) await storage.check(file, input.revision, next)
          else
            unwrap(
              await doc.save(change.model.plan.revision, input.revision, async (_, guard) => {
                await storage.commit(file, input.revision, next, guard)
                return nextRevision
              }),
            )
          const state = doc.read()
          return {
            scope,
            file,
            contentId,
            dryRun,
            revision: input.revision,
            nextRevision,
            requests,
            locations,
            model: summary,
            versions: {
              draft: state.draft.request,
              evaluation: state.evaluation,
              view: null,
              file: state.file!.evaluation,
            },
          }
        } finally {
          doc.dispose()
        }
      },
    }),
  ],
}
