import { z } from 'zod'
import { assembleEntity, gameSchema, override, valuesSchema } from './core.js'
import { passThrough, readFile } from './contracts.js'
import { located, readOperand, readSource, source, type SourceDocument } from './input.js'
import { entityLifecycle, spawnInput } from './lifecycle.js'
import { remapSource, mapSources } from './locations.js'
import { optionalCompositionInput, pluginFile, selectedFeatures } from './packages.js'
import { inputFile, reject, text, unwrap } from './protocol.js'
import { operation } from './registry.js'

const entity = gameSchema.shape.entities.element
const { components, rules, relations, id } = entity.shape
const members = [...components.element.options, relations.unwrap().element] as const
const part = z.discriminatedUnion('kind', [entity, ...members, rules.element, valuesSchema])
// An anonymous rule has no stable replacement identity.
const replacement = z.discriminatedUnion('kind', [
  ...members,
  rules.element.extend({ id }),
  valuesSchema,
])
export const entitySchemas = {
  entity,
  'spawn-input': spawnInput,
  'entity-part': z.union([part, z.array(part)]),
  'entity-replacement': z.union([replacement, z.array(replacement)]),
}

function parts<S extends z.ZodType>(schema: S, value: unknown): z.output<S>[] {
  // Parse the chosen outer shape directly, keeping scalar and list paths.
  return Array.isArray(value) ? z.array(schema).parse(value) : [schema.parse(value)]
}
function template(input: SourceDocument) {
  const value = input.interpret(entity.parse)
  const diagnose = remapSource(input.diagnose, input.diagnose, (path) =>
    path[0] === 'parts' && path[1] === 0 ? path.slice(2) : undefined,
  )
  // Check named conflicts before opening another file. Linking references
  // belongs to the enclosing game, where all entities are available.
  const result = assembleEntity(value.id, value)
  if (!result.ok) located(diagnose, () => unwrap(result))
  return { value, result }
}

function origins(base: SourceDocument, extra: SourceDocument, replace: boolean) {
  const resolve = mapSources(base.diagnose, ([key, index, ...rest]) => {
    if (key !== 'parts' || typeof index !== 'number') return
    if (index === 0) return { diagnose: base.diagnose, path: rest }
    const field = replace && rest[0] === 'item' ? rest.slice(1) : rest
    return { diagnose: extra.diagnose, path: Array.isArray(extra.value) ? [index - 1, ...field] : field }
  })
  // A limit on the combined entity doesn't identify a single input member.
  return (error: Parameters<typeof resolve>[0]) => (error.path[0] === 'parts' ? resolve(error) : [])
}

export const entityRecipes = [
  ...entityLifecycle,
  operation({
    ...optionalCompositionInput,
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
        return unwrap(assembleEntity(id))
      }
      const features = await selectedFeatures(env, args.plugins)
      const input = supplied ? await readSource(env, args) : undefined
      const options = input
        ? input.interpret((raw) => {
            const data = z.record(z.string(), z.json()).parse(raw)
            if (Object.hasOwn(data, 'id') && data.id !== id)
              reject('entity.identity', ['id'], '옵션과 엔티티 ID가 서로 다릅니다.')
            return data
          })
        : {}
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
    verb: 'validate',
    summary: 'Check an entity template and its local member identities before game linking',
    args: z.strictObject({ ...source, passThrough }),
    result: z.union([
      entity,
      z.strictObject({
        valid: z.literal(true),
        id,
        components: z.int(),
        rules: z.int(),
        relations: z.int(),
      }),
    ]),
    async run({ env }, args) {
      const { value } = template(await readSource(env, args))
      return args.passThrough
        ? value
        : {
            valid: true,
            id: value.id,
            components: value.components.length,
            rules: value.rules.length,
            relations: value.relations?.length ?? 0,
          }
    },
  }),
  ...(['compose', 'override'] as const).map((verb) =>
    operation({
      ...readFile,
      verb,
      id: 'required',
      summary:
        verb === 'compose'
          ? 'Compose entities, components, creation values, rules or relations'
          : 'Replace named members or locally supplied creation values in a new entity template',
      args: z.strictObject({
        ...source,
        with: inputFile(
          verb === 'compose'
            ? 'One entity-part declaration or a list (- for stdin)'
            : 'One entity-replacement declaration or a list (- for stdin)',
        ),
        passThrough,
      }),
      result: entity,
      async run({ env, command }, args) {
        const base = await readSource(env, args)
        const checked = template(base)
        const extra = await readOperand(env, args.with, 'with')
        const replace = verb === 'override'
        const additions = extra.interpret((value) =>
          replace ? parts(replacement, value).map((item) => override(item)) : parts(part, value),
        )
        return located(origins(base, extra, replace), () =>
          unwrap(assembleEntity(command.resource.id!, checked.result, additions)),
        )
      },
    }),
  ),
]
