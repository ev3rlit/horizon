import * as runtime from '../../../src/engine/declaration/index.js'
import { isRuntime, validateRuntime } from './runtime-project.js'
import { z } from 'zod'
import { declarationSource, EngineFault, serializeWorld, worldSchema, type World } from './core.js'
import { manifestName, manifestSchema, readManifest, verifyManifest } from './manifest.js'
import { passThrough, readFile } from './contracts.js'
import {
  revisionedSource,
  documents,
  publishDocument,
  edit,
  encode,
  expectRevision,
} from './documents.js'
import { decode, inputPath, readSource, readText, source, type SourceDocument } from './input.js'
import type { RecipeFiles } from './recipe-locations.js'
import { runWorld, buildProject, suggestBookmarks } from './headless.js'
import { testWorld } from './world-test.js'
import { entityId } from './program.js'
import {
  inputFile,
  identifier,
  LocatedFailure,
  name,
  reject,
  text,
  type Environment,
} from './protocol.js'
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
export function compileProject(input: unknown, files: RecipeFiles = {}) {
  const project = projectSchema.parse(input)
  const { world, diagnose } = assemble(project.base, project.parts, project.id, files)
  return { project, world, diagnose, summary: describe(project, world) }
}
const projectWorld = (input: SourceDocument) =>
  input.interpret((value) => compileProject(value, { project: input }))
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
  files: RecipeFiles,
  dryRun?: boolean,
) {
  const { project, summary, world } = compileProject(input, files)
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
  schemas: { project: projectSchema, 'project-manifest': manifestSchema },
  suggestions: { bookmark: suggestBookmarks(projectWorld) },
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
        world: inputFile('Project world template (- for stdin)').optional(),
        ...additions,
        output: text.describe('Defaults to <id>.project.json').optional(),
        dryRun,
      }),
      result: report,
      async run({ env, command }, args) {
        const id = command.resource.id!
        const { world: base, input } = await template(env, args.world)
        const { list, added } = await parts(env, args, false)
        return save(
          env,
          args.output ?? id + '.project.json',
          { version: 1, kind: 'everlight.cli-project', id, base, parts: list },
          null,
          { base: input, added },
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
        const input = await revisionedSource(env, args.file)
        const value = projectWorld(input)
        return { ...value.summary, revision: input.revision, project: value.project }
      },
    }),
    operation({
      ...edit,
      verb: 'compose',
      summary: 'Append game, domain or replay declarations with a revision check',
      args: z.strictObject({ file, ...additions, dryRun }),
      result: report,
      async run({ env, command }, args) {
        const input = await revisionedSource(env, args.file)
        const value = input.interpret(projectSchema.parse)
        expectRevision(command.context.expectedRevision, input.revision, !args.dryRun)
        const { list, added } = await parts(env, args)
        value.parts.push(...list)
        return save(env, args.file, value, input.revision, { project: input, added }, args.dryRun)
      },
    }),
    operation({
      ...readFile,
      verb: 'validate',
      summary: 'Validate a runtime, recipe or folder manifest and its relative declarations',
      args: z.strictObject({ ...source, passThrough }),
      result: z.union([
        summary.extend({ valid: z.literal(true) }),
        z.strictObject({ valid: z.literal(true), hash: z.string(), instances: z.array(z.string()) }),
        z.object({ kind: z.literal('runtime') }).catchall(z.json()),
        projectSchema,
        z.strictObject({ valid: z.literal(true), manifest: manifestSchema }),
        manifestSchema,
      ]),
      async run({ env }, args) {
        const path = inputPath(args)
        if (path.split(/[\\/]/).at(-1) === manifestName) {
          const content = await readText(env, path).catch((error) => {
            if (error instanceof EngineFault && error.data.code === 'input.read') return undefined
            throw error
          })
          const parsed = readManifest(content)
          const base = path.slice(0, -manifestName.length)
          const checked = parsed.ok
            ? await verifyManifest(parsed.value, (file) => readText(env, base + file))
            : parsed
          if (!checked.ok)
            throw new LocatedFailure(
              checked.error,
              content === undefined
                ? []
                : declarationSource(content, 'json', path).diagnose(checked.error),
            )
          return args.passThrough ? checked.value : { valid: true, manifest: checked.value }
        }
        const source = await readSource(env, args)
        if (isRuntime(source.value)) {
          const report = source.interpret(validateRuntime)
          return args.passThrough ? source.value : report
        }
        const data = projectWorld(source)
        return args.passThrough ? data.project : { ...data.summary, valid: true }
      },
    }),
    operation({
      ...readFile,
      verb: 'compile',
      summary: 'Compile a runtime declaration or lower a recipe into an engine world',
      args: z.strictObject({ ...source, passThrough }),
      result: z.union([
        worldSchema,
        z.strictObject({ ir: z.json(), hash: z.string(), dependencies: z.array(z.json()) }),
      ]),
      async run({ env }, args) {
        const input = await readSource(env, args)
        return isRuntime(input.value) ? input.interpret(runtime.compile) : projectWorld(input).world
      },
    }),
  ],
}
