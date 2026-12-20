import { z } from 'zod'
import {
  compileGameResult,
  compileGame,
  initialChangeSchema,
  domainSchema,
  replaySchema,
  scenarioSchema,
  simulationSchema,
  fragmentSchema,
  gameResult,
  gameSchema,
  override,
  type GameLibrary,
} from './core.js'
import { passThrough, readFile } from './contracts.js'
import { located, readOperand, readSource, source, type SourceDocument } from './input.js'
import { mapSources } from './locations.js'
import { linkingOrigin, type Fragment } from './game-origins.js'
import { optionalCompositionInput, pluginFile, selectedFeatures } from './packages.js'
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
  'initial-change': initialChangeSchema,
  'game-fragment': fragmentSchema,
  'game-replacement': z.union([named, replacements]),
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

function build(parts: Fragment[], fragment = false) {
  const values = parts.map((part) => part.value)
  const assembled = gameResult(values)
  if (!assembled.ok && assembled.error.path[0] === 'parts' && parts.length)
    return located(assemblyOrigin(parts), () => unwrap<never>(assembled))
  // A shared catalog and relation types can precede their first placement.
  // The consumer still has to link the complete game before it can run.
  if (fragment && assembled.ok) return assembled.value
  const result = assembled.ok ? compileGameResult(assembled.value) : assembled
  if (result.ok) return result.value.ir
  const diagnose = parts.length && linkingOrigin(parts, values, assembled, result.error.path)
  if (!diagnose) return unwrap<never>(result)
  return located(diagnose, () => unwrap<never>(result))
}
const primary = {
  ...source,
  plugins: pluginFile,
  fragment: z.boolean().describe('Assemble a reusable fragment without linking the game').optional(),
  passThrough,
}
export const gameRecipes = [
  operation({
    ...readFile,
    verb: 'edit',
    summary:
      'Apply initial values to selected placements or their shared bases and return the linked game',
    args: z.strictObject({
      ...source,
      with: inputFile('Initial field change or list (- for stdin)'),
      passThrough,
    }),
    result: gameSchema,
    async run({ env }, args) {
      const doc = await readSource(env, args)
      const plan = doc.interpret((value) => compileGame(value))
      const edits = await readOperand(env, args.with, 'with')
      const changes = edits.interpret((value) =>
        Array.isArray(value)
          ? initialChangeSchema.array().min(1).parse(value)
          : [initialChangeSchema.parse(value)],
      )
      const diagnose = mapSources(doc.diagnose, ([group, index, ...rest]) =>
        group === 'changes'
          ? { diagnose: edits.diagnose, path: Array.isArray(edits.value) ? [index, ...rest] : rest }
          : undefined,
      )
      return located(diagnose, () => plan.withInitial(changes).ir)
    },
  }),
  operation({
    ...optionalCompositionInput,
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
      return build(main ? fragments(main, features) : [], args.fragment)
    },
  }),
  ...(['compose', 'override'] as const).map((verb) =>
    operation({
      ...readFile,
      verb,
      summary:
        verb === 'compose'
          ? 'Combine game fragments, lists and compositions, linking the game by default'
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
        return build(
          [...fragments(left, selected), ...fragments(right, selected, 'with', replace)],
          args.fragment,
        )
      },
    }),
  ),
]
