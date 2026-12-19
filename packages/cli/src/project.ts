import { z } from 'zod'
import { serializeWorld, worldSchema, type World } from './core.js'
import { passThrough, readFile } from './contracts.js'
import { document, documents, publishDocument, edit, encode, expectRevision } from './documents.js'
import { decode, readDocument, source } from './input.js'
import { runWorld, buildProject } from './headless.js'
import { testWorld } from './world-test.js'
import { entityId } from './program.js'
import { identifier, name, reject, text, type Environment } from './protocol.js'
import { additions, assemble, parts, projectSchema, template, type Project } from './recipes.js'
import { operation, type Resource } from './registry.js'

const file = text.describe('Project file')
const dryRun = z.boolean().describe('Check the proposed composition without saving').optional()
const summary = z.strictObject({
  id: name,
  entities: z.array(entityId),
  systems: z.array(entityId),
  inputs: z.int(),
  parts: z.int(),
})
function describe(project: Project, world: World) {
  const game = world.simulation?.game
  return {
    id: project.id,
    entities: game?.entities.map((e) => e.id) ?? [],
    systems: game?.systems.map((s) => s.id) ?? [],
    inputs: world.simulation?.inputs?.length ?? 0,
    parts: project.parts.length,
  }
}
export function compileProject(input: unknown) {
  const project = projectSchema.parse(input)
  const world = assemble(project.base, project.parts, project.id)
  return { project, world, summary: describe(project, world) }
}
const projectWorld = (input: unknown) => compileProject(input).world
const report = summary.extend({
  file: text,
  baseRevision: identifier.nullable(),
  nextRevision: identifier,
  applied: z.boolean(),
})
async function save(
  env: Environment,
  file: string,
  input: unknown,
  baseRevision: string | null,
  dryRun?: boolean,
) {
  const { project, summary, world } = compileProject(input)
  const output = encode(file, project)
  const opened = compileProject(decode(output, file))
  if (serializeWorld(opened.world) !== serializeWorld(world))
    reject('project.roundTrip', ['parts'], '저장 후 합성된 월드가 달라졌습니다.')
  const store = documents(env)
  const result = report.parse({
    ...summary,
    file,
    baseRevision,
    nextRevision: store.revision(output),
    applied: !dryRun,
  })
  await publishDocument(store, file, baseRevision, output, result.applied)
  return result
}
export const project: Resource = {
  kind: 'project',
  aliases: ['projects'],
  identifier: name,
  summary: 'An ordered set of world and game declarations with portable inputs',
  schemas: { project: projectSchema },
  operations: [
    buildProject(projectWorld),
    runWorld(projectWorld, true),
    testWorld(projectWorld),
    operation({
      ...edit,
      revision: false,
      verb: 'create',
      id: 'required',
      summary: 'Start a new project from an optional template and game fragment',
      args: z.strictObject({
        world: text.optional(),
        ...additions,
        output: text.describe('Defaults to <id>.project.json').optional(),
        dryRun,
      }),
      result: report,
      async run({ env, command }, args) {
        const id = command.resource.id!
        if (args.world === '-' && args.with === '-')
          reject(
            'input.conflict',
            ['arguments', 'with'],
            '두 선언에 표준 입력을 함께 지정할 수 없습니다.',
          )
        const base = await template(env, args.world)
        const list = await parts(env, args, false)
        return save(
          env,
          args.output ?? id + '.project.json',
          { version: 1, kind: 'everlight.cli-project', id, base, parts: list },
          null,
          args.dryRun,
        )
      },
    }),
    operation({
      ...readFile,
      verb: 'inspect',
      summary: 'Inspect authored fragments and the linked entity list',
      args: z.strictObject({ file }),
      result: summary.extend({ revision: identifier, project: projectSchema }),
      async run({ env }, args) {
        const { value, revision } = await document(env, args.file, compileProject)
        return { ...value.summary, revision, project: value.project }
      },
    }),
    operation({
      ...edit,
      verb: 'compose',
      summary: 'Append game, domain or replay declarations with a revision check',
      args: z.strictObject({ file, ...additions, dryRun }),
      result: report,
      async run({ env, command }, args) {
        const { value, revision } = await document(env, args.file, projectSchema.parse)
        expectRevision(command.context.expectedRevision, revision, !args.dryRun)
        value.parts.push(...(await parts(env, args)))
        return save(env, args.file, value, revision, args.dryRun)
      },
    }),
    operation({
      ...readFile,
      verb: 'validate',
      summary: 'Validate the recipe and link all world dependencies',
      args: z.strictObject({ ...source, passThrough }),
      result: z.union([summary.extend({ valid: z.literal(true) }), projectSchema]),
      async run({ env }, args) {
        const data = compileProject(await readDocument(env, args))
        return args.passThrough ? data.project : { ...data.summary, valid: true }
      },
    }),
    operation({
      ...readFile,
      verb: 'compile',
      summary: 'Lower project fragments into a standalone engine world',
      args: z.strictObject({ ...source, passThrough }),
      result: worldSchema,
      run: async ({ env }, args) => compileProject(await readDocument(env, args)).world,
    }),
  ],
}
