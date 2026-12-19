import { z } from 'zod'
import { checkArguments } from './options.js'
import { asIssue, EngineFault, issue } from './core.js'
import {
  identifier,
  name,
  parse,
  reject,
  type Command,
  type Environment,
  type Permission,
} from './protocol.js'

export type Call = {
  command: Command
  env: Environment
  registry: Registry
}
type Effect = 'read' | 'execute' | 'preview' | 'edit' | 'workspace' | 'control'
type Policy = {
  verb: string
  summary: string
  id?: 'required' | 'optional'
  positional?: readonly string[]
  tail?: string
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
  const { run, args, result, ...policy } = spec
  if (typeof run !== 'function') throw new Error('Missing handler for ' + policy.verb)
  return Object.freeze({
    ...policy,
    args,
    result,
    async invoke(call: Call) {
      const input = parse(args, call.command.arguments, ['arguments'])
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
  registry: Registry
  env: Environment
  file?: string
  world?: string
  data?: string
  plugins?: string
  session?: string
}
export type Resource = {
  schemas?: Readonly<Record<string, DeclarationSchema>>
  kind: string
  aliases?: readonly string[]
  summary: string
  identifier?: z.ZodString
  identifiers?: (query: IdentifierQuery) => readonly string[] | Promise<readonly string[]>
  operations: readonly Operation[]
}
export function jsonSchema(schema: z.ZodType) {
  return z.toJSONSchema(schema, { io: 'input' })
}
export function describeOperation(op: Operation) {
  const { args, result, invoke: _, ...policy } = op
  return { ...policy, arguments: jsonSchema(args), result: z.toJSONSchema(result, { io: 'output' }) }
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
    for (const resource of resources) this.register(resource)
  }
  register(resource: Resource) {
    const names = [resource.kind, ...(resource.aliases ?? [])]
    if (new Set(names).size !== names.length || names.some((key) => this.kinds.has(name.parse(key))))
      throw new Error('Resource name collision: ' + names.join(', '))
    const existing = this.schemas()
    for (const id of Object.keys(resource.schemas ?? {})) {
      if (existing.has(name.parse(id))) throw new Error('Schema name collision: ' + id)
    }
    const verbs = resource.operations.map((op) => name.parse(op.verb))
    for (const op of resource.operations) {
      if (op.defaultResource && this.defaultKind(op.verb))
        throw new Error('Ambiguous default resource for ' + op.verb)
    }
    if (
      !verbs.length ||
      new Set(verbs).size !== verbs.length ||
      resource.operations.some((op) => typeof op.invoke !== 'function' || !op.permissions.length)
    )
      throw new Error('Expected distinct, executable operations with permissions')
    const entry = Object.freeze({
      ...resource,
      aliases: Object.freeze(names.slice(1)),
      operations: Object.freeze(resource.operations.map(registeredOperation)),
      schemas: Object.freeze({ ...resource.schemas }),
    })
    for (const key of names) this.kinds.set(key, entry)
    return () => {
      for (const key of names) if (this.kinds.get(key) === entry) this.kinds.delete(key)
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
