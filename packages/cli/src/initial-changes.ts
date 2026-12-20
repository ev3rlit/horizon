import { z } from 'zod'
import {
  compileGame,
  initialChangeSchema as change,
  issue,
  signalKeySchema,
  type GamePlan,
  type SourcePath,
} from './core.js'
import { fieldNames, fieldSource } from './component-inspection.js'
import { passThrough, readFile } from './contracts.js'
import { preview } from './documents.js'
import { fieldRef } from './field-address.js'
import { located, readSource, readOperand, source, type SourceDocument, type Diagnose } from './input.js'
import { mapSources } from './locations.js'
import { identifiers, list, page, slice } from './members.js'
import { orderedParts } from './ordered-parts.js'
import { inputFile } from './protocol.js'
import { operation, type Resource } from './registry.js'

type Edit = z.output<typeof change>
const batch = change.array().nonempty()
const parts = orderedParts(change, batch)
const documents = z.strictObject({
  ...source,
  with: inputFile('Initial value change or list (- for stdin)'),
})
const contribution = z.strictObject({
  initial: change.shape.value.optional(),
  inputs: fieldSource.shape.inputs,
})
const impact = z.strictObject({
  source: fieldSource.omit({ inputs: true }),
  before: contribution,
  after: contribution,
  edits: z
    .array(z.int().nonnegative())
    .nonempty()
    .describe('Zero-based edit indices in field inheritance order'),
  effective: z
    .int()
    .nonnegative()
    .optional()
    .describe('Winning edit index, absent when an existing value takes precedence'),
})

// For successful edits, use only the input paths actually reported by the
// revised plan. A later placement value can still shadow a changed base.
function* impacts(before: GamePlan, after: GamePlan, updates: Edit[]) {
  const indices = new Map<string, number>()
  updates.forEach(({ target, template }, i) => {
    const source = after.sourceOf(target)!
    const input = source.inputs.find(([group, id]) =>
      template ? group === 'templates' && id === template : group === 'entities',
    )
    if (input) indices.set(JSON.stringify(input), i)
  })
  for (const { id } of after.ir.entities) {
    const original = new Map(before.fields(id).map((field) => [JSON.stringify(field.definition), field]))
    for (const { schema: _, initial, inputs, ...source } of after.fields(id)) {
      const edits = inputs.map((path) => indices.get(JSON.stringify(path)))
      const supplied = edits.filter((index) => index !== undefined)
      if (!supplied.length) continue
      const old = original.get(JSON.stringify(source.definition))!
      const effective = edits.at(-1)
      yield {
        source,
        before: { inputs: old.inputs, ...(old.initial !== undefined && { initial: old.initial }) },
        after: { inputs, ...(initial !== undefined && { initial }) },
        edits: supplied,
        ...(effective !== undefined && { effective }),
      }
    }
  }
}

// On rejection there is no revised plan. The linker may name the input
// at its destination in the game, even if it was supplied by --with.
function editOrigins(
  doc: SourceDocument,
  operand: SourceDocument,
  plan: GamePlan,
  updates: Edit[],
): Diagnose {
  const addresses = new Map<string, number>()
  updates.forEach(({ target, template }, index) => {
    const source = plan.sourceOf(target)
    if (!source) return
    const base = template ? ['templates', template] : source.placement
    const address =
      source.definition[0] === 'entities'
        ? [...source.definition, 'initial']
        : [...base, 'values', target.component, ...(target.path ?? [])]
    addresses.set(JSON.stringify(address), index)
  })
  const edited = (index: number, rest: SourcePath) => ({
    diagnose: operand.diagnose,
    path: Array.isArray(operand.value) ? [index, ...rest] : rest,
  })
  const diagnose = mapSources(doc.diagnose, (path) => {
    if (path[0] === 'changes' && typeof path[1] === 'number') return edited(path[1], path.slice(2))
    for (let length = path.length; length >= 4; length--) {
      const index = addresses.get(JSON.stringify(path.slice(0, length)))
      if (index !== undefined) return edited(index, ['value', ...path.slice(length)])
    }
  })
  return (error) => {
    const rows = diagnose(error)
    if (error.code !== 'component.constraint') return rows
    const sources = fieldSource.shape.inputs.safeParse(error.context.sources)
    if (!sources.success) return rows
    const seen = new Set<number>()
    const related = sources.data.flatMap((path) => {
      const index = addresses.get(JSON.stringify(path))
      if (index === undefined || seen.has(index)) return []
      seen.add(index)
      return diagnose(issue(error.code, { kind: error.kind, phase: error.phase, path }))
    })
    return [...rows, ...related]
  }
}

export const initialChanges: Resource = {
  kind: 'initial-change',
  aliases: ['initial-changes'],
  summary: 'Initial values for placements or shared bases before a game starts',
  identifier: signalKeySchema,
  identifiers: identifiers(fieldNames),
  schemas: { 'initial-changes': parts.schema },
  operations: [
    operation({
      verb: 'create',
      id: 'required',
      effect: 'read',
      permissions: ['read'],
      summary: 'Set an initial value at Entity.component or a nested field',
      args: z.strictObject({
        template: change.shape.template.describe('Change this shared base instead of the placement'),
        value: change.shape.value.describe('Initial value as JSON'),
        passThrough,
      }),
      result: change,
      run({ command }, { value, template }) {
        return { target: fieldRef(command.resource.id!), value, ...(template && { template }) }
      },
    }),
    operation({
      ...readFile,
      verb: 'compose',
      summary: 'Combine initial edits in order for plan initial-changes or edit game',
      args: documents.extend({ passThrough }),
      result: batch,
      async run({ env }, args) {
        const first = parts.read(await readSource(env, args))
        const second = parts.read(await readOperand(env, args.with, 'with'))
        return [...first, ...second]
      },
    }),
    operation({
      ...preview,
      verb: 'plan',
      summary: 'Preview placement inputs affected by an edit without running the simulation',
      args: documents.extend(list.pick({ offset: true, limit: true }).shape),
      result: page(impact),
      async run({ env }, args) {
        const doc = await readSource(env, args)
        const plan = doc.interpret((value) => compileGame(value))
        const operand = await readOperand(env, args.with, 'with')
        const updates = parts.read(operand)
        let diagnose: Diagnose | undefined
        const revised = located(
          (error) => (diagnose ??= editOrigins(doc, operand, plan, updates))(error),
          () => plan.withInitial(updates),
        )
        return slice(impacts(plan, revised, updates), args)
      },
    }),
  ],
}
