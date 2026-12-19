import { z } from 'zod'
import starter from '../examples/starter.world.json' with { type: 'json' }
import {
  compileDomain,
  compileGame,
  compileScenario,
  composeEntity,
  composeWorld,
  defineWorld,
  domainSchema,
  expandGame,
  game,
  gameFeatures,
  gameSchema,
  replaySchema,
  scenarioSchema,
  simulationSchema,
  sourceSchema,
  worldSchema,
  type World,
  type WorldPart,
  type GamePart,
} from './core.js'
import { passThrough, readFile } from './contracts.js'
import { located, readDocument, readSource, readOperand, source, type SourceDocument } from './input.js'
import { recipeLocations, within, type RecipeFiles } from './recipe-locations.js'
import { remapSource } from './locations.js'
import { pluginFile, selectedFeatures } from './packages.js'
import { author, scenarioSources } from './program.js'
import { inputFile, name, reject, text, type Environment } from './protocol.js'
import { operation } from './registry.js'

const entity = gameSchema.shape.entities.element
const system = gameSchema.shape.systems.element
const composition = sourceSchema.pick({ version: true, compose: true })
const binding = simulationSchema.shape.bindings.element
const program = scenarioSchema.options[1]
const part = z.union([
  entity,
  system,
  composition,
  gameSchema,
  binding,
  program,
  domainSchema,
  replaySchema,
])
export const projectSchema = z.strictObject({
  kind: z.literal('everlight.cli-project'),
  version: z.literal(1),
  id: name,
  base: worldSchema,
  parts: z.array(part).max(256),
})
export type Project = z.output<typeof projectSchema>
type Part = Project['parts'][number]
export const additions = {
  with: inputFile('Entity, system, game, binding, scenario, domain, or - for stdin').optional(),
  replay: inputFile('Ordered replay file to append (- for stdin)').optional(),
  data: author.data,
  plugins: pluginFile,
}
type Additions = z.output<z.ZodObject<typeof additions>>
export async function template(env: Environment, file?: string) {
  const input = file ? await readOperand(env, file, 'world') : undefined
  return { input, world: input ? input.interpret(defineWorld) : defineWorld(starter) }
}
function composed(value: unknown) {
  return !!value && typeof value === 'object' && 'compose' in value
}

async function fragment(env: Environment, input: SourceDocument, args: Additions) {
  const value = input.value
  if (args.plugins && !composed(value))
    reject(
      'input.conflict',
      ['arguments', 'plugins'],
      '플러그인 선택에는 compose가 있는 조각이 필요합니다.',
    )
  if (value && typeof value === 'object' && 'kind' in value && value.kind === 'scenario') {
    const sources = await scenarioSources(env, args)
    return input.interpret((doc) => compileScenario(doc, { ...sources, traceSource: input.trace }).ir)
  }
  if (args.data)
    reject(
      'input.conflict',
      ['arguments', 'data'],
      '데이터 번들은 시나리오 조각에만 사용할 수 있습니다.',
    )
  // Resolve only the new selected fragment. Reopening the project must not
  // require the implementation registry or the original selection file.
  if (args.plugins) {
    const features = await selectedFeatures(env, args.plugins)
    return input.interpret((doc) => expandGame(features, doc, input.trace))
  }
  return input.interpret(part.parse)
}
export async function parts(env: Environment, args: Additions, required = true) {
  if (!args.with && (args.data || args.plugins))
    reject('input.required', ['arguments', 'with'], '선택한 기능이나 번들을 사용할 조각을 지정하세요.')
  const result: Part[] = []
  const added: SourceDocument[] = []
  if (args.with) {
    const input = await readOperand(env, args.with, 'with')
    result.push(await fragment(env, input, args))
    added.push(input)
  }
  if (args.replay) {
    const input = await readOperand(env, args.replay, 'replay')
    result.push(input.interpret(replaySchema.parse))
    added.push(input)
  }
  if (required && !result.length)
    reject('input.required', ['arguments', 'with'], '합성할 조각이나 재생 입력을 지정하세요.')
  return { list: result, added }
}
function gamePart(
  item: Part,
  features: Awaited<ReturnType<typeof selectedFeatures>> = gameFeatures,
): GamePart | readonly GamePart[] {
  if (!Array.isArray(item)) {
    if ('compose' in item) return features.expand(item)
    if ('entities' in item || item.kind === 'entity' || item.kind === 'system') return item
  }
  return reject(
    'composition.kind',
    ['arguments', 'with'],
    '게임에는 게임, 합성 선언, 엔티티 또는 시스템 조각이 필요합니다.',
  )
}

/** Preserve authored fragments until lowering. A resolved scenario carries its own
 * seeded recording. Mixing two independent seeds would not preserve its meaning. */
export function assemble(base: World, parts: Part[], title = base.name, files: RecipeFiles = {}) {
  const sources = recipeLocations(parts.length, files)
  sources.template(base.simulation)
  const nodes: WorldPart[] = []
  let seed = base.seed,
    fixed = !!base.simulation
  for (const [index, item] of parts.entries()) {
    const site = sources.part(index)
    if (Array.isArray(item)) {
      sources.replay(site, item)
      nodes.push(...item)
    } else if ('kind' in item && item.kind === 'scenario') {
      if (fixed && seed !== item.seed)
        located(sources.diagnose, () =>
          reject(
            'project.seed',
            ['parts', index, 'seed'],
            '이미 연결한 게임과 시나리오의 시드가 다릅니다.',
            { seed, scenario: item.seed },
          ),
        )
      fixed = true
      seed = item.seed
      const { ir } = within(site, () => compileScenario(item))
      sources.scenario(site, ir)
      nodes.push(ir.game, ...ir.inputs)
    } else if ('kind' in item && item.kind === 'domain') {
      const plan = within(site, () => compileDomain(item))
      fixed = true
      sources.domain(site, plan.ir)
      nodes.push(plan.ir.game, ...plan.ir.bindings)
    } else if ('kind' in item && item.kind === 'bind') {
      sources.binding(site)
      nodes.push(item)
    } else {
      if ('compose' in item) {
        nodes.push(within(site, () => expandGame(gameFeatures, item, sources.trace(site))))
      } else {
        if ('entities' in item) sources.game(item, site)
        else sources.single(site, item.kind === 'entity' ? 'entities' : 'systems')
        nodes.push(within(site, () => game(item)))
      }
      fixed = true
    }
  }
  return {
    world: located(sources.diagnose, () => composeWorld(title, { ...base, seed }, nodes)),
    diagnose: sources.diagnose,
  }
}

const withPart = inputFile('Second declaration file, or - for stdin')
export const entityRecipes = [
  operation({
    ...readFile,
    verb: 'create',
    id: 'required',
    summary: 'Declare an empty entity or expand a registered feature from its options',
    args: z.strictObject({ ...source, with: text.optional(), plugins: pluginFile, passThrough }),
    result: entity,
    async run({ env, command }, args) {
      const id = command.resource.id!
      const supplied = args.file || args.stdin || args.inputFormat
      if (!args.with) {
        if (supplied || args.plugins)
          reject('input.conflict', ['arguments', 'with'], '옵션을 사용할 기능 이름을 지정하세요.')
        return composeEntity(id)
      }
      const features = await selectedFeatures(env, args.plugins)
      const input = supplied ? await readSource(env, args) : undefined
      const options = input ? input.interpret(z.record(z.string(), z.json()).parse) : {}
      if (Object.hasOwn(options, 'id') && options.id !== id)
        reject('entity.identity', ['id'], '옵션과 엔티티 ID가 서로 다릅니다.')
      const expand = () =>
        features.expand({
          version: 1,
          compose: [{ use: args.with, options: { ...options, id } }],
        })
      // Only the options come from this input. Engine paths name the full call,
      // while errors raised by the feature itself are relative to the options.
      const items = input
        ? located(
            remapSource(input.diagnose, input.diagnose, (path) =>
              path[0] === 'compose' ? path.slice(3) : path,
            ),
            expand,
          )
        : expand()
      if (
        items.length !== 1 ||
        !('kind' in items[0]) ||
        items[0].kind !== 'entity' ||
        items[0].id !== id
      )
        reject(
          'entity.expansion',
          ['arguments', 'with'],
          '이 기능은 요청한 엔티티 하나를 생성하지 않습니다.',
        )
      return items[0]
    },
  }),
  operation({
    ...readFile,
    verb: 'compose',
    id: 'required',
    summary: 'Combine two entity templates as a reusable declaration',
    args: z.strictObject({ ...source, with: withPart, passThrough }),
    result: entity,
    async run({ command, env }, args) {
      return composeEntity(
        command.resource.id!,
        entity.parse(await readDocument(env, args)),
        entity.parse(await readDocument(env, { file: args.with })),
      )
    },
  }),
]
export const composeGameOperation = operation({
  ...readFile,
  verb: 'compose',
  summary: 'Compose two game fragments and link the resulting game',
  args: z.strictObject({ ...source, with: withPart, plugins: pluginFile, passThrough }),
  result: gameSchema,
  async run({ env }, args) {
    const left = await readSource(env, args),
      right = await readOperand(env, args.with, 'with')
    if (args.plugins && !composed(left.value) && !composed(right.value))
      reject('input.conflict', ['arguments', 'plugins'], '한 조각 이상에 compose가 필요합니다.')
    const features = await selectedFeatures(env, args.plugins)
    const a = left.interpret((value) => gamePart(part.parse(value), features))
    const b = right.interpret((value) => gamePart(part.parse(value), features))
    return compileGame(game(a, b)).ir
  },
})
export const worldRecipes = [
  operation({
    ...readFile,
    verb: 'create',
    id: 'required',
    summary: 'Declare a named world from the built-in template or a supplied world',
    args: z.strictObject({ ...source, passThrough }),
    result: worldSchema,
    async run({ env, command }, args) {
      const base =
        args.file || args.stdin || args.inputFormat
          ? (await readSource(env, args)).interpret(defineWorld)
          : defineWorld(starter)
      return assemble(base, [], command.resource.id!).world
    },
  }),
  operation({
    ...readFile,
    verb: 'compose',
    summary: 'Link a world, game declarations, bindings and replay inputs',
    args: z.strictObject({ ...source, ...additions, passThrough }),
    result: worldSchema,
    async run({ env }, args) {
      const base = await readSource(env, args)
      const world = base.interpret(defineWorld)
      const { list, added } = await parts(env, args)
      return assemble(world, list, world.name, { base, added }).world
    },
  }),
]
