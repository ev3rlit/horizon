import { z } from 'zod'
import {
  compileGameResult,
  domainSchema,
  replaySchema,
  scenarioSchema,
  simulationSchema,
  expandGame,
  fragmentSchema,
  gameResult,
  gameSchema,
  override,
  type GamePart,
  type GameLibrary,
  type SourcePath,
} from './core.js'
import { passThrough, readFile } from './contracts.js'
import {
  located,
  readOperand,
  readSource,
  relocateProjection,
  source,
  type SourceDocument,
} from './input.js'
import { mapSources } from './locations.js'
import { pluginFile, selectedFeatures } from './packages.js'
import { inputFile, reject, unwrap } from './protocol.js'
import { operation } from './registry.js'

const named = z.discriminatedUnion('kind', [
  gameSchema.shape.entities.element,
  gameSchema.shape.systems.element,
])
const replacements = z.array(named).max(8192)
const worldOnly = z.union([
  simulationSchema.shape.bindings.element,
  scenarioSchema.options[1],
  domainSchema,
  replaySchema,
])
export const gamePartSchemas = {
  'game-fragment': fragmentSchema,
  'game-replacement': z.union([named, replacements]),
}
type Expansion = Parameters<NonNullable<Parameters<GameLibrary['expand']>[1]>>
type Fragment = {
  input: SourceDocument
  value: GamePart
  path: SourcePath
  feature?: { call: number; project: Expansion[2]; offset: Expansion[3]; options: Expansion[4] }
  wrapped?: boolean
}
const composition = (input: SourceDocument) =>
  !!input.value && typeof input.value === 'object' && 'compose' in input.value

function fragments(
  input: SourceDocument,
  features: GameLibrary,
  operand: 'file' | 'with' = 'file',
  replace = false,
): Fragment[] {
  if (replace) {
    const list = input.interpret((value) =>
      Array.isArray(value) ? replacements.parse(value) : [named.parse(value)],
    )
    return list.map((value, index) => ({
      input,
      value: override(value),
      path: Array.isArray(input.value) ? [index] : [],
      wrapped: true,
    }))
  }
  if (composition(input)) {
    const calls: Fragment['feature'][] = []
    const list = input.interpret((value) =>
      features.expand(value, (call, part, project, offset, options) => {
        calls[part] = { call, project, offset, options }
      }),
    )
    return list.map((value, i) => ({
      input,
      value,
      path: ['compose', calls[i]!.call, 'options'],
      feature: calls[i],
    }))
  }
  const parsed = input.interpret((value) => {
    const result = fragmentSchema.safeParse(value)
    if (result.success) return result.data
    if (worldOnly.safeParse(value).success)
      reject(
        'composition.kind',
        ['arguments', operand],
        '게임에는 게임, 합성 선언, 엔티티 또는 시스템 조각이 필요합니다.',
      )
    throw result.error
  })
  return (Array.isArray(parsed) ? parsed : [parsed]).map((value, index) => ({
    input,
    value,
    path: Array.isArray(input.value) ? [index] : [],
  }))
}

function assemblyOrigin(parts: Fragment[]) {
  const diagnose = mapSources(parts[0].input.diagnose, ([key, index, ...rest]) => {
    if (key !== 'parts' || typeof index !== 'number' || !parts[index]) return
    const { value, input, path, feature, wrapped } = parts[index]
    if (feature) {
      const group =
        'kind' in value && value.kind === 'override' && value.item.kind === 'system'
          ? 'systems'
          : 'entities'
      input.trace(group, index, path)
      return { diagnose: input.diagnose, path: [group, index] }
    }
    const field = wrapped && rest[0] === 'item' ? rest.slice(1) : rest
    return { diagnose: input.diagnose, path: [...path, ...field] }
  })
  return diagnose
}

// Revisit already checked plain data only when linking failed. Let the public
// assembly tracer resolve slots, including overrides across documents. No
// user feature, source read, or game computation is repeated here.
function linkingOrigin(parts: Fragment[], values: GamePart[]) {
  type Site = { input: SourceDocument; path: SourcePath }
  const slots: Record<'entities' | 'systems', Site[]> = { entities: [], systems: [] }
  const counts = parts.map(() => ({ entities: 0, systems: 0 }))
  expandGame(
    {
      expand(_source, record) {
        for (let i = 0; i < values.length; i++) {
          const feature = parts[i].feature
          // All fragments produced by one invocation share its options. The
          // engine snapshots them once per call and retains each local offset.
          const first = i - (feature?.offset ?? 0)
          record?.(first, i, feature?.project, feature?.offset, feature?.options)
        }
        return values
      },
    },
    values,
    (group, index, origin, project) => {
      const item = origin[1]
      if (typeof item !== 'number') return
      const { input, value, path, feature, wrapped } = parts[item]
      if (feature) {
        input.trace(group, index, path, relocateProjection(project, origin, path))
        slots[group][index] = { input, path: [group, index] }
      } else if ('version' in value) {
        slots[group][index] = { input, path: [...path, group, counts[item][group]++] }
      } else {
        slots[group][index] = {
          input,
          path: value.kind === 'override' && !wrapped ? [...path, 'item'] : path,
        }
      }
    },
  )
  return mapSources(parts[0].input.diagnose, ([group, index, ...rest]) => {
    if ((group !== 'entities' && group !== 'systems') || typeof index !== 'number') return
    const site = slots[group][index]
    if (site) return { diagnose: site.input.diagnose, path: [...site.path, ...rest] }
  })
}

function build(parts: Fragment[]) {
  const values = parts.map((part) => part.value)
  const assembled = gameResult(values)
  if (!assembled.ok) {
    if (parts.length && assembled.error.path[0] === 'parts')
      return located(assemblyOrigin(parts), () => unwrap<never>(assembled))
    return unwrap<never>(assembled)
  }
  const result = compileGameResult(assembled.value)
  if (result.ok) return result.value.ir
  const [group, index] = result.error.path
  if (!parts.length || (group !== 'entities' && group !== 'systems') || typeof index !== 'number')
    return unwrap<never>(result)
  return located(linkingOrigin(parts, values), () => unwrap<never>(result))
}
const primary = { ...source, plugins: pluginFile, passThrough }
export const gameRecipes = [
  operation({
    ...readFile,
    verb: 'create',
    summary: 'Create an empty game or link one fragment, a list, or a feature composition',
    args: z.strictObject(primary),
    result: gameSchema,
    async run({ env }, args) {
      const main = args.file || args.stdin || args.inputFormat ? await readSource(env, args) : undefined
      if (args.plugins && (!main || !composition(main)))
        reject(
          'input.conflict',
          ['arguments', 'plugins'],
          '선택한 기능에 대한 compose 선언이 필요합니다.',
        )
      const features = await selectedFeatures(env, args.plugins)
      return build(main ? fragments(main, features) : [])
    },
  }),
  ...(['compose', 'override'] as const).map((verb) =>
    operation({
      ...readFile,
      verb,
      summary:
        verb === 'compose'
          ? 'Combine game fragments, lists and compositions, then link the whole game'
          : 'Replace named entities or systems without changing their declaration slots',
      args: z.strictObject({
        ...primary,
        with: inputFile(
          verb === 'compose'
            ? 'Second game fragment or composition (- for stdin)'
            : 'Entity or system, individually or as a list (- for stdin)',
        ),
      }),
      result: gameSchema,
      async run({ env }, args) {
        const left = await readSource(env, args)
        const replace = verb === 'override'
        const right = await readOperand(env, args.with, 'with')
        if (args.plugins && !composition(left) && (replace || !composition(right)))
          reject('input.conflict', ['arguments', 'plugins'], '한 조각 이상에 compose가 필요합니다.')
        const selected = await selectedFeatures(env, args.plugins)
        return build([...fragments(left, selected), ...fragments(right, selected, 'with', replace)])
      },
    }),
  ),
]
