import { z } from 'zod'
import { parseArguments, withConditions, type ArgumentCondition } from './conditions.js'
import { checkArguments } from './options.js'
import { asIssue, EngineFault, issue } from './core.js'
import { identifier, name, reject, type Command, type Environment, type Permission } from './protocol.js'

export type Call = {
  command: Command
  env: Environment
  registry: Registry
}
type Effect = 'read' | 'execute' | 'preview' | 'edit' | 'workspace' | 'control'
type Identifier = z.ZodString | z.ZodTemplateLiteral
type Policy = {
  verb: string
  summary: string
  id?: 'required' | 'optional'
  /** Override the resource's identifier shape for this operation only. */
  identifier?: Identifier
  positional?: readonly string[]
  tail?: string
  /** Argument sets required or excluded by a named option. */
  conditions?: readonly ArgumentCondition[]
  permissions: readonly Permission[]
  previewPermissions?: readonly Permission[]
  /** Extra permissions for explicitly supplied arguments, in preview and normal execution. */
  argumentPermissions?: Readonly<Record<string, readonly Permission[]>>
  defaultResource?: boolean
  effect: Effect
  session?: 'optional' | 'required'
  revision?: boolean
  stream?: boolean
}
export type Operation = Policy & {
  args: z.ZodObject
  result: z.ZodType
  invoke: (call: Call) => Promise<unknown>
}

export function operation<A extends z.ZodObject, R extends z.ZodType>(
  spec: Policy & { args: A; result: R; run: (call: Call, args: z.output<A>) => unknown },
): Operation {
  const { run, args: shape, conditions, result, ...policy } = spec
  const linked = withConditions(shape, conditions)
  if (typeof run !== 'function') throw new Error('Missing handler for ' + policy.verb)
  return Object.freeze({
    ...policy,
    ...linked,
    result,
    async invoke(call: Call) {
      const input = parseArguments(linked.args, call.command.arguments)
      const output = await run(call, input)
      const checked = result.safeParse(output)
      if (!checked.success)
        throw new EngineFault(
          issue('command.result', {
            kind: 'invariant',
            cause: asIssue(checked.error),
            message: '결과가 등록된 스키마와 다릅니다.',
          }),
        )
      return checked.data
    },
  })
}

export type DeclarationSchema = z.ZodType | (() => unknown)
export type IdentifierQuery = {
  /** Present when completing an operation on the resource itself. */
  verb?: string
  registry: Registry
  env: Environment
  file?: string
  world?: string
  data?: string
  plugins?: string
  session?: string
  room?: string
  peer?: string
  scope?: string
}
type IdentifierProvider = (query: IdentifierQuery) => readonly string[] | Promise<readonly string[]>
export type Resource = {
  schemas?: Readonly<Record<string, DeclarationSchema>>
  kind: string
  aliases?: readonly string[]
  summary: string
  identifier?: Identifier
  identifiers?: IdentifierProvider
  suggestions?: Readonly<Record<string, IdentifierProvider>>
  operations: readonly Operation[]
}
// Go's regexp parser limits nested counted repeats to a product of 1000.
// A path suffix contains a 63-character repeat. Three adjacent groups of
// up to 11 suffixes express exactly the same range as up to 33 in one group.
// Only change the portable representation, including inside identifier unions.
const segment = String.raw`(?:\.[A-Za-z][A-Za-z0-9_-]{0,63})`
export function jsonSchema(schema: z.ZodType, io: 'input' | 'output' = 'input') {
  return z.toJSONSchema(schema, {
    io,
    override({ jsonSchema }) {
      const pattern = jsonSchema.pattern
      if (typeof pattern !== 'string' || !pattern.includes(segment)) return
      const rest = (segment + '{0,11}').repeat(2)
      jsonSchema.pattern = pattern
        .replaceAll(segment + '{0,33}', segment + '{0,11}' + rest)
        .replaceAll(segment + '{1,33}', segment + '{1,11}' + rest)
    },
  })
}
export function describeOperation(op: Operation) {
  const { args, result, identifier, invoke: _, ...policy } = op
  return {
    ...policy,
    ...(identifier && { identifier: jsonSchema(identifier) }),
    arguments: jsonSchema(args),
    result: jsonSchema(result, 'output'),
  }
}
export function describeResource(resource: Resource) {
  return {
    kind: resource.kind,
    aliases: resource.aliases ?? [],
    summary: resource.summary,
    identifier: jsonSchema(resource.identifier ?? identifier),
    enumerable: !!resource.identifiers,
    operations: resource.operations.map(describeOperation),
  }
}

function registeredOperation(op: Operation): Operation {
  if (op.verb === 'help') throw new Error('Reserved verb: help')
  if (op.identifier && !op.id) throw new Error('An identifier schema requires an id slot: ' + op.verb)
  if (!op.permissions.includes(op.effect))
    throw new Error('Operation lacks permission for its declared effect: ' + op.verb)
  if (
    op.previewPermissions &&
    (!op.previewPermissions.includes('preview') || !Object.hasOwn(op.args.shape, 'dryRun'))
  )
    throw new Error('Preview permissions require preview and an explicit dryRun option')
  checkArguments(op)
  const conditional = Object.entries(op.argumentPermissions ?? {}).map(([key, permissions]) => {
    if (!Object.hasOwn(op.args.shape, key) || !permissions.length)
      throw new Error('Expected a declared argument and nonempty permissions for ' + key)
    const absent = op.args.shape[key].safeParse(undefined)
    if (absent.success && absent.data !== undefined)
      throw new Error('An argument with conditional permissions cannot have a default: ' + key)
    return [key, Object.freeze([...permissions])] as const
  })
  return Object.freeze({
    ...op,
    permissions: Object.freeze([...op.permissions]),
    ...(op.argumentPermissions && {
      argumentPermissions: Object.freeze(Object.fromEntries(conditional)),
    }),
    ...(op.previewPermissions && { previewPermissions: Object.freeze([...op.previewPermissions]) }),
    ...(op.positional && { positional: Object.freeze([...op.positional]) }),
  })
}

export class Registry {
  private readonly kinds = new Map<string, Resource>()

  constructor(...resources: Resource[]) {
    if (resources.length) this.registerAll(...resources)
  }

  register(resource: Resource) {
    return this.registerAll(resource)
  }

  /** Keep a whole extension private until its last operation is ready.
   * Already linked operations keep their identity for in-flight pipelines. */
  registerAll(...resources: Resource[]) {
    if (!resources.length) throw new Error('Expected a nonempty group of resources')
    const additions = new Map<string, Resource>()
    const schemas = this.schemas()
    const defaults = new Set(
      this.list().flatMap((item) =>
        item.operations.filter((op) => op.defaultResource).map((op) => op.verb),
      ),
    )
    for (const resource of resources) {
      const { operations, aliases, schemas: declared, ...rest } = resource
      const names = [rest.kind, ...(aliases ?? [])]
      for (const key of names) {
        name.parse(key)
        if (this.kinds.has(key) || additions.has(key)) throw new Error('Resource name collision: ' + key)
      }
      if (new Set(names).size !== names.length)
        throw new Error('Resource name collision: ' + names.join(', '))
      const owned = Object.freeze({ ...declared })
      for (const [key, schema] of Object.entries(owned)) {
        if (schemas.has(name.parse(key))) throw new Error('Schema name collision: ' + key)
        schemas.set(key, schema)
      }
      const verbs = operations.map((op) => name.parse(op.verb))
      if (
        !verbs.length ||
        new Set(verbs).size !== verbs.length ||
        operations.some((op) => typeof op.invoke !== 'function' || !op.permissions.length)
      )
        throw new Error('Expected distinct, executable operations with permissions')
      for (const op of operations) {
        if (!op.defaultResource) continue
        if (defaults.has(op.verb)) throw new Error('Ambiguous default resource for ' + op.verb)
        defaults.add(op.verb)
      }
      for (const [key, provider] of Object.entries(rest.suggestions ?? {}))
        if (
          typeof provider !== 'function' ||
          !operations.some((op) => Object.hasOwn(op.args.shape, key))
        )
          throw Error('Expected a provider for a declared argument: ' + key)
      const entry = Object.freeze({
        ...rest,
        ...(rest.suggestions && { suggestions: Object.freeze({ ...rest.suggestions }) }),
        aliases: Object.freeze(names.slice(1)),
        operations: Object.freeze(operations.map(registeredOperation)),
        schemas: owned,
      })
      for (const key of names) additions.set(key, entry)
    }
    for (const [key, entry] of additions) this.kinds.set(key, entry)
    return () => {
      for (const [key, entry] of additions) if (this.kinds.get(key) === entry) this.kinds.delete(key)
    }
  }
  list() {
    return [...new Set(this.kinds.values())].sort((a, b) => (a.kind < b.kind ? -1 : 1))
  }
  schemas() {
    return new Map(this.list().flatMap((r) => Object.entries(r.schemas ?? {})))
  }
  defaultKind(verb: string) {
    return this.list().find((r) => r.operations.some((op) => op.verb === verb && op.defaultResource))
      ?.kind
  }
  resource(kind: string) {
    return (
      this.kinds.get(kind) ??
      reject('resource.unknown', ['resource', 'kind'], '등록되지 않은 리소스입니다.', { kind })
    )
  }
  resolve(verb: string, kind: string) {
    const resource = this.resource(kind)
    const op = resource.operations.find((op) => op.verb === verb)
    if (!op) reject('command.unsupported', ['verb'], '지원하지 않는 명령 조합입니다.', { verb, kind })
    return { resource, op }
  }
}
