import { z } from 'zod'
import { fragmentSchema, sourceSchema, type GameLibrary } from './core.js'
import { passThrough, readFile } from './contracts.js'
import {
  comparisonInputs,
  located,
  readOperand,
  readSource,
  source,
  type SourceDocument,
} from './input.js'
import { featureOrigins } from './locations.js'
import { orderedParts } from './ordered-parts.js'
import { selectedFeatures } from './packages.js'
import { gameInput } from './program.js'
import { inputFile, reject } from './protocol.js'
import { operation, type Resource } from './registry.js'

const calls = sourceSchema.shape.compose
const direct = calls.element.options[0]
const { maxItems } = z.toJSONSchema(calls)
const list = z.array(direct).min(1)
const ordered = orderedParts(direct, maxItems === undefined ? list : list.max(maxItems))
const composition = z.strictObject({
  version: sourceSchema.shape.version,
  compose: ordered.schema.options[1],
})
const options = z.strictObject({ ...gameInput, passThrough })
type Entry = z.output<typeof direct>
type Part = { doc: SourceDocument; items: Entry[]; optionsOnly?: boolean }

function read(doc: SourceDocument): Part {
  return { doc, items: ordered.read(doc) }
}

// Expand once for validation, with no entity binding. A system can refer to
// parts that its caller will supply later. Keep the original options intact.
function expand(features: GameLibrary, left: Part, right?: Part) {
  const data = {
    version: composition.shape.version.value,
    compose: right ? [...left.items, ...right.items] : left.items,
  }
  const diagnose = featureOrigins(left.doc, ([key, index, ...rest]) => {
    if (key !== 'compose' || typeof index !== 'number') return
    const appended = right && index >= left.items.length
    const part = appended ? right : left
    const { doc } = part
    if (part.optionsOnly) return { doc, path: rest.slice(1) }
    const local = appended ? index - left.items.length : index
    return { doc, path: Array.isArray(doc.value) ? [local, ...rest] : rest }
  })
  const fragments = located(diagnose, () => features.expand(data))
  return { data, fragments }
}

// Reading the author's choices must also work when the selected package
// isn't installed. A catalog-backed call remains a scenario part.
function original(doc: SourceDocument) {
  return doc.interpret((raw) => {
    if (raw && typeof raw === 'object' && 'kind' in raw) return sourceSchema.parse(raw).compose
    if (raw && typeof raw === 'object' && 'compose' in raw) return composition.parse(raw).compose
    return Array.isArray(raw) ? calls.parse(raw) : [calls.element.parse(raw)]
  })
}

export const featureCalls: Resource = {
  kind: 'call',
  aliases: ['calls', 'feature-call'],
  identifier: direct.shape.use,
  summary: 'A named feature with its original options, reusable in games and scenarios',
  schemas: { 'feature-call': direct, 'feature-calls': ordered.schema },
  async identifiers({ env, file }) {
    return file ? original(await readSource(env, { file })).map((_, i) => String(i)) : []
  },
  operations: [
    operation({
      ...readFile,
      verb: 'create',
      id: 'required',
      summary: 'Check feature options and return an unexpanded call',
      args: options,
      result: direct,
      async run({ command, env }, args) {
        const files = comparisonInputs(env)
        const features = await selectedFeatures(files, args.plugins)
        const use = command.resource.id!
        if (!features.search().some((item) => item.use === use))
          reject('capability.missing', ['resource', 'id'], '기능을 찾을 수 없습니다.', { id: use })
        const doc = await readSource(files, args)
        const item = { use, options: doc.interpret(direct.shape.options.parse) }
        expand(features, { doc, items: [item], optionsOnly: true })
        return item
      },
    }),
    operation({
      ...readFile,
      verb: 'compose',
      summary: 'Append checked feature calls, retaining the authored order and options',
      args: options.extend({ with: inputFile('Second feature call or list (- for stdin)') }),
      result: composition.shape.compose,
      async run({ env }, args) {
        const files = comparisonInputs(env)
        const features = await selectedFeatures(files, args.plugins)
        const left = read(await readSource(files, args))
        const right = read(await readOperand(files, args.with, 'with'))
        return expand(features, left, right).data.compose
      },
    }),
    operation({
      ...readFile,
      verb: 'compile',
      summary: 'Produce a game composition or expand calls into game fragments without linking them',
      args: options.extend({ emit: z.enum(['composition', 'fragments']).optional() }),
      result: z.union([composition, fragmentSchema.options[1]]),
      async run({ env }, args) {
        const files = comparisonInputs(env)
        const features = await selectedFeatures(files, args.plugins)
        const result = expand(features, read(await readSource(files, args)))
        return args.emit === 'fragments' ? result.fragments : result.data
      },
    }),
    operation({
      ...readFile,
      verb: 'export',
      id: 'optional',
      identifier: z
        .string()
        .regex(/^(0|[1-9][0-9]*)$/)
        .describe('Zero-based call index'),
      summary: 'Extract one call or the full list from source data without expanding plugins',
      args: z.strictObject({ ...source, passThrough }),
      result: z.union([calls.element, calls]),
      async run({ env, command }, args) {
        const items = original(await readSource(env, args))
        const id = command.resource.id
        if (id === undefined) return items
        const item = items[Number(id)]
        if (!item) reject('call.missing', ['resource', 'id'], '기능 호출 번호를 확인하세요.', { id })
        return item
      },
    }),
  ],
}
