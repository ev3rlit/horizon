import { z } from 'zod'
import { checkTree, freeze, sameData } from '../declarations.js'
import { id } from '../identifier.js'
import { attempt, EngineFault, issue, type Result, type SourcePath } from '../result.js'
import { compile as compileOperation } from '../operation/compile.js'
import type { Document as OpDocument, Declaration } from '../operation/normal.js'
import type { Plan } from '../operation/plan.js'
import type { Value } from '../composition/record-language.js'
import { mapChildren, isNode } from '../composition/record-tree.js'
import { resultUnit, type Unit } from '../units/catalog.js'
import {
  declarationSchema,
  meaningSchema,
  registry,
  reject,
  resolveFields,
  checkMeaning,
  type Bound,
  type FieldDeclaration,
  type Rules,
  type Meaning,
  type Ref,
} from './meaning.js'
import {
  exchangeSchema,
  validateExchanges,
  linkTransfers,
  type Exchange,
  type TransferBinding,
  type TransferRule,
  type Contribution,
} from './transfer.js'
import { fieldPorts, openReader, type FieldBinding, type Reader } from './reader.js'

export type Expressions = Readonly<Record<string, Declaration<unknown>>>
export type FieldSpec<O extends Expressions = Expressions> = Readonly<{
  fields: readonly Ref[]
  outputs: O
  exchanges?: readonly Exchange[]
}>
export type ProgramDocument = Readonly<{
  kind: 'field'
  version: 1
  fields: readonly FieldDeclaration[]
  outputs: Readonly<Record<string, OpDocument>>
  inputs: Readonly<Record<string, Meaning>>
  exchanges: readonly Exchange[]
  signatures: Readonly<Record<string, { inputs: readonly Meaning[]; output: Meaning }>>
}>
export type FieldOptions = Readonly<{
  inputs?: Readonly<Record<string, Meaning>>
  rules?: Rules
  optimize?: { share?: boolean; fuse?: boolean; fold?: boolean }
}>
export type Program<T = Record<string, unknown>> = Readonly<{
  document: ProgramDocument
  explain(): {
    fields: readonly Bound[]
    outputs: Record<string, ReturnType<Plan['explain']>>
    writes: string[]
    reads: string[]
  }
  open(binding: FieldBinding): Result<Reader<T>>
  link(binding: TransferBinding): Result<Contribution>
}>
const inputsSchema = z.record(z.string().regex(/^[A-Za-z][A-Za-z0-9_]*$/), meaningSchema)
const schema = z.strictObject({
  fields: z.array(declarationSchema),
  outputs: z.record(id, z.unknown()),
  exchanges: z.array(exchangeSchema).default([]),
})
const stored = schema.extend({
  kind: z.literal('field'),
  version: z.literal(1),
  inputs: inputsSchema,
  signatures: z.record(
    z.string(),
    z.strictObject({ inputs: z.array(meaningSchema), output: meaningSchema }),
  ),
})
function sort<T>(record: Record<string, T>) {
  return Object.fromEntries(
    Object.keys(record)
      .sort()
      .map((k) => [k, record[k]]),
  ) as Record<string, T>
}
export type LinkedOutput = { plan: Plan; meaning?: Meaning }
const ratio: Meaning = { quantity: 'number', unit: 'ratio', shape: 'scalar', support: 'point' }
function outputMeaning(
  doc: OpDocument,
  fields: Map<string, Bound>,
  inputs: Record<string, Meaning>,
  path: SourcePath,
  reads: Set<string>,
) {
  type Annotated = Meaning & { coordinates?: Bound['domain'] }
  const views = new Map<string, Annotated | undefined>()
  function visit(v: Value, p: SourcePath): Annotated | undefined {
    if (!isNode(v)) return typeof v === 'number' ? ratio : undefined
    if ('read' in v) return v.read.startsWith('input.') ? inputs[v.read.slice(6)] : undefined
    if ('view' in v) {
      if (!views.has(v.view)) views.set(v.view, visit(doc.views[v.view], [...path, 'views', v.view]))
      return views.get(v.view)
    }
    if ('op' in v) {
      if (v.op === 'vfAtXZ' || v.op === 'vfAtXYZ') {
        const [name, ...coords] = v.args
        const b = typeof name === 'string' ? fields.get(name) : undefined
        if (!b) return reject('missing', [...p, 'args', 0])
        if (
          v.op !== (b.domain.axes === 'xz' ? 'vfAtXZ' : 'vfAtXYZ') ||
          coords.length !== b.domain.axes.length
        )
          reject('axes', p)
        for (const [i, q] of coords.entries()) {
          const a = visit(q, [...p, 'args', i + 1])
          if (!a || a.shape !== 'scalar' || (a.unit !== 'ratio' && a.unit !== b.domain.unit))
            reject('unit', [...p, 'args', i + 1])
        }
        for (const key of b.sources) reads.add(key)
        return { ...b.value, coordinates: b.domain }
      }
      const [a, b] = v.args.map((arg, i) => visit(arg, [...p, 'args', i]))
      if (!a || !b || !['add', 'mul', 'div'].includes(v.op)) return
      if (a.shape !== 'scalar' || b.shape !== 'scalar') return reject('unit', p)
      if (a.coordinates && b.coordinates && !sameData(a.coordinates, b.coordinates))
        return reject('axes', p)
      if (v.op === 'add') {
        if (a.support !== b.support) reject('support', p)
        if (
          a.band !== b.band ||
          a.quantity !== b.quantity ||
          a.basis !== b.basis ||
          a.component !== b.component
        )
          reject('unit', p)
      }
      let unit: Unit
      try {
        unit = resultUnit(v.op === 'add' ? 'sum' : v.op === 'mul' ? 'times' : 'per', a.unit, b.unit, p)
      } catch {
        return reject('unit', p)
      }
      if (unit === a.unit) return a
      if (unit === b.unit) return b
      return { ...ratio, unit, quantity: 'derived', coordinates: a.coordinates ?? b.coordinates }
    }
    mapChildren(v, (child, suffix) => {
      visit(child, [...p, ...suffix])
      return child
    })
    return
  }
  const result = visit(doc.value as Value, [...path, 'value'])
  if (!result) return
  const { coordinates: _, ...meaning } = result
  return meaning
}
function build(input: unknown, options: FieldOptions): Program {
  checkTree(input)
  const saved = !!input && typeof input === 'object' && Object.hasOwn(input, 'kind')
  const parsed = saved ? stored.safeParse(input) : schema.safeParse(input)
  if (!parsed.success)
    return reject(
      'schema',
      parsed.error.issues[0].path.map((x) => (typeof x === 'number' ? x : String(x))),
    )
  const { fields, outputs, exchanges } = parsed.data
  const previous = saved ? stored.parse(input) : undefined
  const inputs = sort(inputsSchema.parse(options.inputs ?? previous?.inputs ?? {}))
  if (previous && !sameData(previous.inputs, inputs)) reject('schema', ['inputs'])
  const rules = registry(options.rules)
  const bound = resolveFields(fields, rules)
  const signatures: Record<string, { inputs: readonly Meaning[]; output: Meaning }> = Object.create(null)
  for (const f of fields)
    if ('rule' in f) {
      const r = rules.get(f.rule)
      if (r) signatures[f.rule] = { inputs: r.inputs, output: r.output }
    }
  if (previous && !sameData(signatures, previous.signatures)) reject('rule', ['signatures'])
  const validated = validateExchanges(exchanges)
  if (!validated.ok) throw new EngineFault(validated.error)
  const reads = new Set<string>(),
    writes = new Set<string>()
  for (const [i, e] of exchanges.entries()) {
    for (const end of ['from', 'to', 'input'] as const) {
      const path = ['exchanges', i, end],
        target = bound.get(e[end])
      if (!target) return reject('missing', path)
      if (target.domain.clock !== e.clock) reject('clock', path)
      if (target.value.shape !== 'scalar') reject('unit', path)
      if (end === 'input') {
        for (const k of target.sources) reads.add(k)
        continue
      }
      if (!('owner' in target.declaration) || target.declaration.owner !== e.owner)
        reject('writer', path)
      if (target.value.quantity !== e.quantity || target.value.unit !== e.unit) reject('unit', path)
      if (e.quantity === 'mass' && target.value.support !== 'cellTotal') reject('support', path)
      writes.add(e[end])
    }
    const source = bound.get(e.from)!,
      destination = bound.get(e.to)!
    if (source.value.component !== destination.value.component) reject('unit', ['exchanges', i, 'to'])
    if (source.domain.space !== destination.domain.space) reject('axes', ['exchanges', i, 'to'])
    for (const [k, v] of Object.entries(e.bindings ?? {})) {
      const extra = bound.get(v)
      if (!extra) return reject('missing', ['exchanges', i, 'bindings', k])
      if (extra.domain.clock !== e.clock) reject('clock', ['exchanges', i, 'bindings', k])
      for (const key of extra.sources) reads.add(key)
    }
  }
  const slots = Object.fromEntries(
    Object.entries(inputs).map(([k, m]) => {
      checkMeaning(m, ['inputs', k])
      return [k, m.shape === 'scalar' ? z.number() : z.tuple([z.number(), z.number(), z.number()])]
    }),
  )
  const links = new Map<string, LinkedOutput>()
  for (const [name, value] of Object.entries(sort(outputs))) {
    const path = ['outputs', name]
    const result = compileOperation(value as Declaration, {
      inputs: slots,
      ports: fieldPorts,
      optimize: options.optimize,
    })
    if (!result.ok) throw new EngineFault({ ...result.error, path: [...path, ...result.error.path] })
    const plan = result.value
    links.set(name, { plan, meaning: outputMeaning(plan.document, bound, inputs, path, reads) })
  }
  const byId = (a: { id: string }, b: { id: string }) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
  const document: ProgramDocument = freeze({
    kind: 'field',
    version: 1,
    fields: fields.sort(byId),
    inputs,
    signatures: sort(signatures),
    outputs: Object.fromEntries([...links].map(([k, l]) => [k, l.plan.document])),
    exchanges: exchanges.sort(byId),
  })
  return Object.freeze({
    document,
    explain: () => ({
      fields: document.fields.map((f) => bound.get(f.id)!),
      outputs: Object.fromEntries([...links].map(([k, l]) => [k, l.plan.explain()])),
      reads: [...reads].sort(),
      writes: [...writes].sort(),
    }),
    open: (binding: FieldBinding) => openReader(binding, bound, rules, links),
    link(binding: TransferBinding) {
      // The trigger can be an impulse while the conserved quantity is mass.
      // Validate its declared unit even for a host law that ignores units.
      const rules: Record<string, TransferRule> = Object.create(null)
      for (const [name, law] of Object.entries(binding.rules ?? {})) {
        if (typeof law !== 'function') continue
        rules[name] = (input, available, exchange) => {
          const expected = bound.get(exchange.input)!.value.unit
          const component = bound.get(exchange.from)!.value.component
          if (input.unit !== expected || (component !== undefined && input.component !== component)) {
            throw new EngineFault(
              issue('field.unit', {
                kind: 'rejection',
                path: ['exchanges', exchange.id, 'input'],
                context: { expected, actual: input.unit },
              }),
            )
          }
          return law(input, available, exchange)
        }
      }
      return linkTransfers(document.exchanges, { ...binding, rules })
    },
  })
}
type Values<O extends Expressions> = { [K in keyof O]: O[K] extends Declaration<infer T> ? T : unknown }
/** Normalize and link a portable field document without touching a provider. */
export function compile<const O extends Expressions>(
  input: FieldSpec<O>,
  options?: FieldOptions,
): Result<Program<Values<O>>>
export function compile(input: unknown, options?: FieldOptions): Result<Program>
export function compile(input: unknown, options: FieldOptions = {}): Result<Program> {
  return attempt(() => build(input, options), 'compile', 'field.schema')
}
