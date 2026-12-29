import { z } from 'zod'
import { attempt, checkTree, EngineFault, type Result } from '../../engine'
import { canonical, freeze, same } from '../../ir/data'
import { fault } from '../../ir/fault'
import { parseSource, type RenderingSource } from '../../ir/source'
import { hashText } from '../../shader/hash'
import {
  materialName,
  materialRef,
  materialSource,
  type MaterialDefinition,
  type MaterialFunction,
  type MaterialPlan,
} from './source'

const use = z.string().regex(/^[\w.-]+@[1-9]\d*$/)
const callSchema = z.strictObject({ use, options: z.object({ as: materialName }).catchall(z.json()) })
const path = z.array(materialName).min(1).max(16)
const input = materialName.refine((key) => !['as', 'body', 'out'].includes(key))
const parameter = z.strictObject({
  call: materialName,
  input,
  unit: z.string().min(1),
  min: z.number(),
  max: z.number(),
})

/** An ordered, serializable patch. A path names the affected call or the insertion anchor.
 * Extraction selects the listed calls, in their original declaration order. */
export const materialOverrideSchema = z.strictObject({
  finish: materialName,
  baseDigest: z.string().min(1),
  changes: z
    .array(
      z.discriminatedUnion('op', [
        z.strictObject({ op: z.literal('set'), path, input, expected: z.json(), value: z.json() }),
        z.strictObject({
          op: z.literal('connect'),
          path,
          input,
          expected: materialRef,
          value: materialRef,
        }),
        z.strictObject({ op: z.literal('replace'), path, expected: use, use }),
        z.strictObject({
          op: z.literal('insert'),
          path,
          expected: use,
          where: z.enum(['before', 'after']),
          call: callSchema,
        }),
        z.strictObject({ op: z.literal('remove'), path, expected: callSchema }),
        z.strictObject({
          op: z.literal('extract'),
          path,
          expected: z.array(callSchema).min(1),
          use,
          as: materialName,
          inputs: z.record(materialName, parameter).optional(),
        }),
        z.strictObject({
          op: z.literal('inline'),
          path,
          expected: callSchema,
          definitionDigest: z.string().optional(),
        }),
      ]),
    )
    .min(1)
    .max(1024),
})

export type MaterialOverride = z.output<typeof materialOverrideSchema>
/** A detached validated proposal, including any new named functions required to replay the source. */
export type MaterialVariant = Readonly<{
  source: RenderingSource
  digest: string
  definitions: readonly MaterialDefinition[]
  plan: MaterialPlan
}>
type Config = Readonly<{
  functions: Readonly<Record<string, MaterialFunction>>
  definitions?: readonly MaterialDefinition[]
  validate?: (proposal: MaterialVariant) => Result<unknown>
}>
type Ref = z.output<typeof materialRef>
type Call = { use: string; options: Record<string, unknown> & { as: string } }
type Body = { body: { version: 1; compose: Call[] }; out: Ref }
type Change = MaterialOverride['changes'][number]
type Signature = MaterialFunction['outputs']
type Library = { functions: Config['functions']; definitions: MaterialDefinition[] }
type Rewrite = (ref: Ref) => unknown

function conflict(message: string, path: readonly (string | number)[] = []): never {
  throw fault('material.variant', path, message)
}
function previous(actual: unknown, expected: unknown, path: readonly string[]) {
  if (!same(actual, expected)) conflict('The previous value has changed.', path)
}
function unique(calls: Call[], name: string) {
  const found = calls.filter((call) => call.options.as === name)
  if (found.length !== 1) conflict('Expected one local name.', [name])
  return found[0]
}
function callsOf(body: unknown): Call[] {
  const parsed = z
    .strictObject({ version: z.literal(1), compose: z.array(callSchema).min(1).max(1024) })
    .safeParse(body)
  if (!parsed.success)
    conflict(
      'Expected a material function body. Inline a named definition before changing its internals.',
    )
  return parsed.data.compose
}
function output<T>(ports: Readonly<Record<string, T>>, ref: Ref): T {
  const names = Object.keys(ports)
  const port = ref.port ?? (names.length === 1 ? names[0] : '')
  if (!Object.hasOwn(ports, port)) conflict('Choose an existing output port.', [ref.ref, port])
  return ports[port]
}
export function materialSignature(
  library: Pick<Config, 'functions'> & { definitions: readonly MaterialDefinition[] },
  use: string,
  stack: string[] = [],
): Signature {
  if (stack.includes(use) || stack.length >= 16) conflict('Invalid definition dependency.', [use])
  const def = library.definitions.find((item) => item.use === use)
  if (!def) {
    if (!Object.hasOwn(library.functions, use)) conflict('Unknown pinned function.', [use])
    return library.functions[use].outputs
  }
  const calls = callsOf(def.body)
  return Object.fromEntries(
    Object.entries(def.outputs).map(([port, ref]) => {
      const producer = unique(calls, ref.ref)
      return [port, output(materialSignature(library, producer.use, [...stack, use]), ref)]
    }),
  )
}

// Rewrite references in the enclosing scope only. A substituted argument belongs to the caller.
function transform(value: unknown, rewrite: Rewrite, argument?: (key: string) => unknown): unknown {
  if (Array.isArray(value)) return value.map((x) => transform(x, rewrite, argument))
  if (!value || typeof value !== 'object') return value
  if ('ref' in value && typeof value.ref === 'string') return rewrite(materialRef.parse(value))
  if ('arg' in value) {
    if (!argument || typeof value.arg !== 'string' || Object.keys(value).length !== 1)
      conflict('Unexpected function argument.')
    return argument(value.arg)
  }
  if ('body' in value && 'out' in value) return value
  return Object.fromEntries(
    Object.entries(value).map(([key, v]) => [key, transform(v, rewrite, argument)]),
  )
}
function rewriteCalls(calls: Call[], rewrite: Rewrite) {
  for (const call of calls) call.options = transform(call.options, rewrite) as Call['options']
}
function allocate(stem: string, names: Set<string>) {
  let name = stem
  for (let suffix = 2; names.has(name); suffix++) name = stem + '.' + suffix
  names.add(name)
  return name
}

function extract(scope: Body, change: Extract<Change, { op: 'extract' }>, library: Library) {
  const calls = scope.body.compose
  const selected = new Set(change.expected.map((c) => c.options.as))
  const inside = calls.filter((c) => selected.has(c.options.as))
  previous(inside, change.expected, change.path)
  previous(inside[0].options.as, change.path.at(-1), change.path)
  const outside = calls.filter((c) => !selected.has(c.options.as))
  if (outside.some((c) => c.options.as === change.as))
    conflict('An unselected call has that name.', change.path)
  const args: Record<string, unknown> & { as: string } = { as: change.as }
  const inputs: Record<string, MaterialDefinition['inputs'][string]> = {}
  const outputs: Record<string, Ref> = {}
  const names = new Set(['as'])
  for (const [key, param] of Object.entries(change.inputs ?? {})) {
    if (names.has(key)) conflict('Duplicate or reserved input.', [key])
    const { options } = unique(inside, param.call),
      value = options[param.input]
    if (typeof value !== 'number' || !(value >= param.min && value <= param.max))
      conflict('Only an in-range numeric literal can become a parameter.', [param.call, param.input])
    names.add(key)
    args[key] = value
    inputs[key] = { kind: 'number', unit: param.unit, min: param.min, max: param.max, default: value }
    options[param.input] = { arg: key }
  }
  // Lift each incoming edge once, preserving shared fan-out and the producer's unit.
  const boundaries = new Map<string, string>()
  const required = new Set<string>()
  for (const local of selected) if (local.startsWith('arg.')) names.add(local.slice(4))
  for (const call of inside) {
    call.options = transform(
      call.options,
      (ref) => {
        if (selected.has(ref.ref)) return ref
        const id = canonical(ref)
        let name = boundaries.get(id)
        if (!name) {
          const producer = unique(outside, ref.ref)
          name = allocate(ref.ref + (ref.port ? '.' + ref.port : ''), names)
          required.add(ref.ref)
          inputs[name] = structuredClone(output(materialSignature(library, producer.use), ref))
          args[name] = ref
          boundaries.set(id, name)
        }
        return { arg: name }
      },
      (key) => ({ arg: key }),
    ) as Call['options']
  }
  const exports = new Map<string, string>(),
    ports = new Set<string>()
  function redirect(ref: Ref): Ref {
    if (!selected.has(ref.ref)) return ref
    const id = canonical(ref)
    let port = exports.get(id)
    if (!port) {
      port = allocate(ref.ref + (ref.port ? '.' + ref.port : ''), ports)
      outputs[port] = ref
      exports.set(id, port)
    }
    return { ref: change.as, port }
  }
  rewriteCalls(outside, redirect)
  scope.out = redirect(scope.out)
  if (!ports.size) conflict('The selection has no outgoing edges.', change.path)
  // Independent calls may be interleaved. Insert after the final input and before any consumer.
  const start = Math.max(
    calls.indexOf(inside[0]),
    outside.findLastIndex((call) => required.has(call.options.as)) + 1,
  )
  outside.splice(start, 0, { use: change.use, options: args })
  scope.body.compose = outside
  library.definitions.push({ use: change.use, inputs, outputs, body: { version: 1, compose: inside } })
}

function inline(scope: Body, call: Call, change: Extract<Change, { op: 'inline' }>, library: Library) {
  const definition =
    library.definitions.find((d) => d.use === call.use) ?? library.functions[call.use]?.definition
  if (!definition) conflict('Only a declared function can be inlined.', change.path)
  const { inputs } = definition
  if (change.definitionDigest !== undefined)
    previous(hashText(canonical(definition)), change.definitionDigest, change.path)
  const calls = scope.body.compose
  const index = calls.indexOf(call)
  calls.splice(index, 1)
  const inner = callsOf(definition.body)
  const names = new Set(calls.map((c) => c.options.as))
  const local = new Map<string, string>()
  for (const {
    options: { as },
  } of inner) {
    if (local.has(as)) conflict('Duplicate local name.', [as])
    local.set(as, allocate(names.has(as) ? call.options.as + '.' + as : as, names))
  }
  function rename(ref: Ref): Ref {
    const name = local.get(ref.ref)
    if (!name) conflict('A definition cannot capture an outer reference.', [ref.ref])
    return { ...ref, ref: name }
  }
  function bind(key: string) {
    if (!Object.hasOwn(inputs, key)) conflict('Unknown definition input.', [key])
    if (Object.hasOwn(call.options, key)) return call.options[key]
    const port = inputs[key]
    if (port.kind === 'number' && port.default !== undefined) return port.default
    return conflict('Unbound definition input.', [key])
  }
  for (const item of inner) {
    item.options = transform(item.options, rename, bind) as Call['options']
    item.options.as = local.get(item.options.as)!
  }
  const redirect = (ref: Ref) =>
    ref.ref === call.options.as ? rename(output(definition.outputs, ref)) : ref
  rewriteCalls(calls, redirect)
  scope.out = redirect(scope.out)
  calls.splice(index, 0, ...inner)
}

function apply(root: Body, change: Change, library: Library) {
  let scope = root
  for (const name of change.path.slice(0, -1)) {
    const item = unique(scope.body.compose, name)
    const nested = item.options as unknown as Body
    callsOf(nested.body)
    scope = nested
  }
  const calls = scope.body.compose
  const call = unique(calls, change.path.at(-1)!)
  const i = calls.indexOf(call)
  switch (change.op) {
    case 'set':
    case 'connect': {
      const { input, value } = change
      previous(call.options[input], change.expected, [...change.path, input])
      if (change.op === 'set') {
        const reject = () => conflict('Use connect for references.', [...change.path, input])
        transform(change.expected, reject)
        transform(value, reject)
      }
      call.options[input] = value
      break
    }
    case 'replace':
      previous(call.use, change.expected, change.path)
      previous(materialSignature(library, call.use), materialSignature(library, change.use), change.path)
      call.use = change.use
      break
    case 'insert':
      previous(call.use, change.expected, change.path)
      calls.splice(i + Number(change.where === 'after'), 0, change.call)
      break
    case 'remove':
      previous(call, change.expected, change.path)
      calls.splice(i, 1)
      break
    case 'inline':
      previous(call, change.expected, change.path)
      inline(scope, call, change, library)
      break
    case 'extract':
      extract(scope, change, library)
      break
  }
}

/** Apply an override to a private copy, resolve the resulting finish once and allow the host to
 * reject the whole proposal. No intermediate edit or extracted definition is published on failure. */
export function applyMaterialVariant(
  source: unknown,
  override: MaterialOverride,
  config: Config,
): Result<MaterialVariant> {
  return attempt(
    () => {
      checkTree(override)
      const changeSet = materialOverrideSchema.parse(override)
      const original = parseSource(source)
      previous(hashText(canonical(original)), changeSet.baseDigest, ['baseDigest'])
      const candidate = structuredClone(original)
      const matches = candidate.program.compose.filter(
        (c) => c.use === 'finish@1' && c.options.id === changeSet.finish,
      )
      if (matches.length !== 1) conflict('Expected one matching finish.', [changeSet.finish])
      const root = matches[0].options as unknown as Body
      callsOf(root.body)
      const library: Library = {
        functions: config.functions,
        definitions: structuredClone([...(config.definitions ?? [])]),
      }
      for (const change of changeSet.changes) apply(root, change, library)
      const checked = parseSource(candidate)
      const resolved = materialSource(library).resolve(root)
      if (!resolved.ok) throw new EngineFault(resolved.error)
      const proposal = freeze({
        source: checked,
        digest: hashText(canonical(checked)),
        definitions: library.definitions,
        plan: resolved.value,
      })
      const approved = config.validate?.(proposal)
      if (approved && !approved.ok) throw new EngineFault(approved.error)
      return proposal
    },
    'validation',
    'render.material.variant',
  )
}
