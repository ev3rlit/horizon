import { z } from 'zod'
import { id } from '../identifier.js'
import { attempt, issue, EngineFault, type Result, type SourcePath } from '../result.js'
import { checkTree, freeze, treeViolation } from '../declarations.js'
import { sourceText } from '../source-text.js'
import { declarationWriter } from '../writing.js'
import type { Definition, Fields } from './definition-types.js'

const ref = z.strictObject({ pkg: id, id, version: z.int().positive() })
const port: z.ZodType = z.lazy(() =>
  z.strictObject({
    type: id,
    unit: id.optional(),
    range: z
      .tuple([z.number(), z.number()])
      .refine(([a, b]) => a <= b)
      .optional(),
    space: id.optional(),
    clock: id.optional(),
    optional: z.boolean().optional(),
    default: z.unknown().optional(),
    fields: z.record(id, port).optional(),
    item: port.optional(),
  }),
)
const ports = z.record(id, port)
const fields = z.record(id, z.unknown())
const effects = z.record(id, ref)
const contract = z.strictObject({
  inputs: ports.optional(),
  outputs: ports.optional(),
  effects: effects.optional(),
  role: id.optional(),
  decorative: z.boolean().optional(),
})
const path = z.array(id)
const changes: z.ZodType = z.lazy(() =>
  z.array(
    z.discriminatedUnion('op', [
      z.strictObject({ op: z.literal('replace'), path, use: ref }),
      z.strictObject({ op: z.literal('remove'), path }),
      z.strictObject({ op: z.literal('add'), path, child: part, before: id.optional() }),
      z.strictObject({ op: z.literal('setField'), path, field: path.min(1), value: z.unknown() }),
      z.strictObject({ op: z.literal('inherit'), path, name: id }),
    ]),
  ),
)
const caps = z.array(id)
const part: z.ZodType = z.lazy(() =>
  z.strictObject({
    kind: z.enum([
      'group',
      'use',
      'provider',
      'slot',
      'when',
      'repeat',
      'control',
      'text',
      'rect',
      'image',
      'icon',
    ]),
    key: id,
    children: z.array(part).optional(),
    ref: ref.optional(),
    inputs: fields.optional(),
    outputs: fields.optional(),
    changes: changes.optional(),
    contract: contract.optional(),
    content: part.optional(),
    child: part.optional(),
    test: z.unknown().optional(),
    yes: part.optional(),
    no: part.optional(),
    items: z.unknown().optional(),
    keyBy: z.unknown().optional(),
    context: fields.optional(),
    decorations: z.array(fields).optional(),
    requires: caps.optional(),
    optional: z.boolean().optional(),
    fallback: part.optional(),
    role: id.optional(),
    events: fields.optional(),
    ...Object.fromEntries(
      'name value min max step disabled checked selected description actions relations readingOrder region label text coverage src icon layout style clip transform bounds placement mask hidden focusable tabIndex multiline placeholder options points modal draggable choices direction format unit'
        .split(' ')
        .map((name) => [name, z.unknown().optional()]),
    ),
  }),
)
const identity = {
  schema: z.literal(1),
  id,
  kind: z.enum(['widget', 'tool', 'workspace', 'tokens', 'presentation', 'interaction']),
  version: z.int().positive(),
}
const action = z.strictObject({ port: id, args: fields.optional() })
const sourceSchema = z.strictObject({
  ...identity,
  inputs: ports.optional(),
  outputs: ports.optional(),
  events: ports.optional(),
  effects: effects.optional(),
  state: fields.optional(),
  context: fields.optional(),
  requires: caps.optional(),
  slots: z.record(id, contract).optional(),
  rules: z
    .array(
      z.strictObject({
        id,
        on: id,
        when: z.unknown().optional(),
        set: fields.optional(),
        emit: action.optional(),
        request: action.optional(),
      }),
    )
    .optional(),
  links: z
    .array(
      z.union([
        z.strictObject({ from: z.string(), to: z.string(), map: z.unknown().optional() }),
        z.strictObject({ output: id, owner: id }),
      ]),
    )
    .optional(),
  placements: z
    .array(
      z.strictObject({
        key: id,
        use: part,
        target: id,
        anchor: z.unknown().optional(),
        presentation: z.unknown().optional(),
        overrides: fields.optional(),
      }),
    )
    .optional(),
  tokens: fields.optional(),
  presentation: fields.optional(),
  body: part.optional(),
})
const derivedSchema = z.strictObject({ ...identity, base: ref, changes })
const normal = new WeakSet<Definition>()
type Locator = (path: SourcePath) => [number, number] | undefined
const locations = new WeakMap<object, Locator>()
const utf8 = new TextEncoder()
const isObject = (v: unknown): v is Fields => !!v && typeof v === 'object' && !Array.isArray(v)
export function span(doc: Definition, path: SourcePath) {
  return locations.get(doc)?.(path)
}
export function fail(code: string, path: SourcePath, doc?: Definition): never {
  const range = doc && span(doc, path)
  throw new EngineFault(
    issue('ui.' + code, {
      kind: 'rejection',
      phase: 'compile',
      path,
      context: { ...(doc && { document: doc.id, version: doc.version }), ...(range && { span: range }) },
    }),
  )
}
export function portable(data: unknown) {
  try {
    checkTree(data)
  } catch (e) {
    const v = treeViolation(e)
    fail(v?.code === 'declaration.cycle' ? 'cycle' : 'nonportable', v?.path ?? [])
  }
}
// Lexical order of Unicode scalar values is UTF-8 byte order. Never use locale sorting.
function compare(a: string, b: string) {
  const x = utf8.encode(a),
    y = utf8.encode(b)
  for (let i = 0; i < Math.min(x.length, y.length); i++) if (x[i] !== y[i]) return x[i] - y[i]
  return x.length - y.length
}
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical)
  if (isObject(value))
    return Object.fromEntries(
      Object.keys(value)
        .sort(compare)
        .map((k) => [k, canonical(value[k])]),
    )
  return Object.is(value, -0) ? 0 : value
}

function checked(data: unknown, locate?: Locator) {
  if (normal.has(data as Definition)) return data as Definition
  portable(data)
  const isDerived = isObject(data) && Object.hasOwn(data, 'base')
  const parsed = (isDerived ? derivedSchema : sourceSchema).safeParse(data)
  if (!parsed.success) {
    const item = parsed.error.issues[0]
    const path = item.path.map((k) => (typeof k === 'number' ? k : String(k)))
    if (item.code === 'unrecognized_keys') path.push(item.keys[0])
    const range = locate?.(path)
    const version = path.at(-1) === 'version' && path.length > 1
    throw new EngineFault(
      issue(version ? 'ui.reference' : 'ui.schema', {
        phase: 'validation',
        path,
        kind: 'rejection',
        context: range ? { span: range } : {},
      }),
    )
  }
  const doc = parsed.data as Definition
  if (!isDerived) {
    const required =
      doc.kind === 'tokens'
        ? 'tokens'
        : doc.kind === 'presentation'
          ? 'presentation'
          : doc.kind === 'interaction'
            ? 'rules'
            : 'body'
    if (!Object.hasOwn(doc, required)) fail('schema', [required], doc)
    if (required === 'body' || required === 'rules') {
      doc.inputs ??= {}
      doc.outputs ??= {}
    }
  }
  const result = freeze(canonical(doc) as Definition)
  normal.add(result)
  if (locate) locations.set(result, locate)
  return result
}

/** Return an immutable, canonical source. Reusing it does not repeat normalization. */
export function normalize(data: unknown): Result<Definition> {
  return attempt(() => checked(data), 'validation', 'ui.schema')
}

/** Parse a UI asset without loading providers. Locations use half-open UTF-8 byte ranges. */
export function read(text: string, format: 'json' | 'yaml' = 'json'): Result<Definition> {
  return attempt(
    () => {
      if (typeof text !== 'string' || (format !== 'json' && format !== 'yaml')) fail('format', [])
      const reader = sourceText(text, format)
      const bytes = ([a, b]: [number, number]): [number, number] => [
        utf8.encode(text.slice(0, a)).length,
        utf8.encode(text.slice(0, b)).length,
      ]
      let value: unknown
      try {
        value = reader.read()
      } catch {
        throw new EngineFault(
          issue('ui.syntax', {
            phase: 'validation',
            kind: 'rejection',
            context: { span: bytes(reader.invalid()) },
          }),
        )
      }
      return checked(value, (path) => {
        const v = reader.range(path)
        return v && bytes(v)
      })
    },
    'validation',
    'ui.syntax',
  )
}

/** Save editable source without flattening referenced parts or serializing a live host. */
export function write(source: unknown, format: 'json' | 'yaml' = 'json'): Result<string> {
  const verified = normalize(source)
  return verified.ok ? declarationWriter(format)(verified.value) : verified
}
