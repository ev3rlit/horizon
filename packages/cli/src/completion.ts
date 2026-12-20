import { z } from 'zod'
import { signalKeySchema } from './core.js'
import { completionChoices } from './conditions.js'
import { acceptsStdin, fields, flagName } from './options.js'
import { checkCancelled } from './protocol.js'
import { jsonSchema, operation, type Call, type IdentifierQuery, type Resource } from './registry.js'

const word = z.string().max(4096)
const safe = z
  .string()
  .max(256)
  .regex(/^[A-Za-z0-9_./-]+(?:#[A-Za-z0-9_-]+)?$/)
  .or(signalKeySchema)
const names = (resource: Resource) => [resource.kind, ...(resource.aliases ?? [])]
const values = (type: z.ZodType) => jsonSchema(type).enum?.map(String) ?? []

/** Treat the unfinished line as data. A lookup may enumerate explicit inputs
 * but never dispatch the command being completed or consume its stdin. */
async function suggest({ env, registry }: Call, words: string[]) {
  const prefix = words.at(-1) ?? ''
  const before = words.slice(0, -1)
  if (before[0] === 'help') before.shift()
  const filter = (choices: readonly string[]) =>
    [...new Set(choices)]
      .filter((item) => item.startsWith(prefix) && safe.safeParse(item).success)
      .sort()
      .slice(0, 512)
  const resources = registry.list()
  const [verb, kind] = before
  if (!verb) return filter(['help', ...resources.flatMap((r) => r.operations.map((op) => op.verb))])
  const active = resources.filter((r) => r.operations.some((o) => o.verb === verb))
  if (!kind && !prefix.startsWith('-')) return filter(active.flatMap(names))
  const implicit = !kind || kind.startsWith('-')
  const resource = active.find((r) =>
    implicit ? r.kind === registry.defaultKind(verb) : names(r).includes(kind),
  )
  if (!resource) return []
  const op = resource.operations.find((o) => o.verb === verb)!
  const flags = fields(op)
  if (!op.revision) flags.delete('--expected-revision')
  if (!op.session) flags.delete('--session')
  const supplied = new Map<string, string>()
  const positionals: string[] = []
  let waiting: string | undefined
  for (const token of before.slice(implicit ? 1 : 2)) {
    if (waiting) {
      supplied.set(waiting, token)
      waiting = undefined
      continue
    }
    if (token === '--') return []
    if (token === '--help' || token === '-h') continue
    if (!token.startsWith('-') || token === '-' || /^-\d/.test(token)) {
      positionals.push(token)
      continue
    }
    const split = token.indexOf('=')
    const name = split < 0 ? token : token.slice(0, split)
    const option = flags.get(name === '-f' ? '--file' : name)
    if (!option || supplied.has(option.key)) return []
    if (split >= 0) supplied.set(option.key, token.slice(split + 1))
    else if (option.type === 'boolean') supplied.set(option.key, 'true')
    else waiting = option.key
  }
  const assigned = positionals.slice(op.id ? 1 : 0)
  for (const [index, value] of assigned.entries()) {
    const key = op.positional?.[index]
    if (!key || supplied.has(key)) return []
    supplied.set(key, value)
  }
  const allowed = completionChoices(op.args, op.conditions, supplied)
  const choices = (key: string, schema: z.ZodType) =>
    filter(
      values(schema).filter(
        (v) =>
          allowed(key, v) &&
          (key !== 'format' || v !== 'ndjson' || (op.stream && !supplied.has('emitCommand'))),
      ),
    )
  const lookup = async (
    target?: Resource,
    path: string | null = 'file',
    identify = target?.identifiers,
  ) => {
    if (!target || !identify) return []
    const file = path === null ? undefined : supplied.get(path),
      world = supplied.get('world'),
      session = supplied.get('session'),
      room =
        supplied.get('room') ??
        (resource.kind === 'room' && target.kind === 'action' ? positionals[0] : undefined),
      peer = supplied.get('peer'),
      plugins = supplied.get('plugins'),
      data = supplied.get('data')
    if (
      (supplied.has('stdin') && path === 'file') ||
      [file, world, data, plugins].includes('-') ||
      (session && (file || data || world || plugins || room || peer)) ||
      (room && file)
    )
      return []
    if (
      (file ||
        world ||
        data ||
        plugins ||
        session ||
        room ||
        target.kind === 'session' ||
        target.kind === 'room') &&
      !env.permissions.includes('filesystem')
    )
      return []
    const project = supplied.get('project') ?? supplied.get('context')
    if (project && env.project !== project) return []
    const query: IdentifierQuery = {
      ...(target === resource && { verb }),
      registry,
      env,
      file,
      world,
      data,
      plugins,
      session,
      room,
      peer,
      scope: supplied.get('scope'),
    }
    try {
      return filter(await identify(query))
    } catch {
      checkCancelled(env.signal)
      // An incomplete path or unavailable source offers no identifiers.
      return []
    }
  }
  if (waiting) {
    if (!allowed(waiting)) return []
    if (resource.kind === 'schema' && (waiting === 'verb' || waiting === 'resource')) {
      if (positionals.length && !['command', 'response'].includes(positionals[0])) return []
      const selected = supplied.get('resource'),
        action = supplied.get('verb')
      if (waiting === 'verb')
        return filter(
          resources
            .filter((r) => !selected || names(r).includes(selected))
            .flatMap((r) => r.operations.map((o) => o.verb)),
        )
      return filter(
        resources.filter((r) => !action || r.operations.some((o) => o.verb === action)).flatMap(names),
      )
    }
    if (waiting === 'resource') return filter(resources.flatMap(names))
    if (waiting === 'session') return lookup(resources.find((r) => r.kind === 'session'))
    if (waiting === 'room') return lookup(resources.find((r) => r.kind === 'room'))
    if (verb === 'run' && resource.kind === 'room' && waiting === 'action')
      return lookup(resources.find((r) => r.kind === 'action'))
    if (
      (resource.kind === 'replay' || resource.kind === 'batch' || resource.kind === 'message') &&
      (waiting === 'event' || waiting === 'entity')
    )
      return lookup(
        resources.find((r) => r.kind === waiting),
        'game',
      )
    if (resource.suggestions && Object.hasOwn(resource.suggestions, waiting))
      return lookup(resource, 'file', resource.suggestions[waiting])
    if (resource.kind === 'event' && waiting === 'entity')
      return lookup(resources.find((r) => r.kind === 'entity'))
    if (waiting === 'otherwise' && verb === 'compose' && resource.kind === 'behavior')
      return lookup(
        resources.find((r) => r.kind === 'action'),
        'domain',
      )
    if (waiting === 'with' && verb === 'create' && resource.kind === 'entity')
      return lookup(
        resources.find((r) => r.kind === 'capability'),
        null,
      )
    const field = flags.get(flagName(waiting))!
    return choices(waiting, field.schema)
  }
  if (prefix.startsWith('-')) {
    for (const [a, b] of [
      ['file', 'stdin'],
      ['format', 'json'],
      ['project', 'context'],
    ]) {
      if (supplied.has(a)) flags.delete(flagName(b))
      if (supplied.has(b)) flags.delete(flagName(a))
    }
    if (supplied.get('format') === 'ndjson') flags.delete('--emit-command')
    const file = supplied.get('file')
    const redirected = [...flags.values()].some(
      ({ key, schema }) => key !== 'file' && supplied.get(key) === '-' && acceptsStdin(schema),
    )
    if (redirected) flags.delete('--stdin')
    if (redirected || (file !== undefined && file !== '-')) flags.delete('--input-format')
    const candidates = [...flags]
      .filter(([, f]) => !supplied.has(f.key) && allowed(f.key))
      .map(([flag]) => flag)
    return filter([...candidates, '--help'])
  }
  // A call selects an existing feature, even when its options come from stdin.
  if (verb === 'create' && resource.kind === 'call' && !positionals.length)
    return lookup(
      resources.find((r) => r.kind === 'capability'),
      null,
    )
  if (op.id && !positionals.length && verb !== 'create') return lookup(resource)
  const argument = op.positional?.[assigned.length]
  if (argument && !supplied.has(argument)) return choices(argument, op.args.shape[argument])
  return []
}

export const shell: Resource = {
  kind: 'shell',
  summary: 'Shell completion from the current registry',
  operations: [
    operation({
      verb: 'complete',
      defaultResource: true,
      permissions: ['read'],
      effect: 'read',
      tail: 'words',
      summary: 'Suggest candidates for shell words after --',
      args: z.strictObject({
        words: z.array(word).max(256).default([]).describe('Words before and including the cursor'),
      }),
      result: z.array(safe),
      run: (call, args) => suggest(call, args.words),
    }),
  ],
}
