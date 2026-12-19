import { z } from 'zod'
import { commandSchema, identifier, reject, text, type Command } from './protocol.js'
import { jsonSchema, type Operation, type Registry } from './registry.js'

const options = {
  project: text,
  context: text,
  session: identifier,
  expectedRevision: identifier,
  requestId: identifier,
  json: z.boolean(),
  format: z.enum(['text', 'json', 'yaml', 'ndjson']),
  timeout: z.int().min(1).max(600000),
  nonInteractive: z.boolean(),
  readOnly: z.boolean(),
  workspace: z.boolean(),
}
const flags = { f: 'file', h: 'help' } as const
export const flagName = (key: string) => '--' + key.replace(/[A-Z]/g, (c) => '-' + c.toLowerCase())
type Format = z.infer<typeof options.format>
export type Invocation = {
  command: Command
  format: Format
  timeout: number
  help?: string[]
  readOnly?: boolean
}

export function fields(op?: Operation) {
  const all = new Map<string, { key: string; type: unknown; schema: z.ZodType }>()
  for (const [key, schema] of Object.entries<z.ZodType>({ ...options, ...op?.args.shape })) {
    const type = jsonSchema(schema).type
    all.set(flagName(key), { key, type, schema })
  }
  return all
}

export function usage(kind: string, op: Operation) {
  const id = op.id === 'required' ? ' <id>' : op.id ? ' [id]' : ''
  const positional = (op.positional ?? []).map((key) => ' <' + key + '>').join('')
  const resource = op.defaultResource ? ' [' + kind + ']' : ' ' + kind
  return 'everlight ' + op.verb + resource + id + positional
}
export function help(registry: Registry, [verb, kind]: string[]) {
  if (verb && kind) registry.resolve(verb, kind)
  const resources = kind ? [registry.resource(kind)] : registry.list()
  const commands = resources.flatMap((r) =>
    r.operations
      .filter((op) => !verb || verb === op.verb)
      .map((op) => ({
        verb: op.verb,
        kind: r.kind,
        usage: usage(r.kind, op),
        summary: op.summary,
        aliases: r.aliases ?? [],
        options: [...fields(op)]
          .filter(([, f]) => Object.hasOwn(op.args.shape, f.key))
          .map(([flag, f]) => ({
            flag,
            type: f.type,
            choices: jsonSchema(f.schema).enum,
            description: f.schema.description ?? jsonSchema(f.schema).description ?? '',
            required: !f.schema.safeParse(undefined).success,
          })),
        permissions: op.permissions,
        previewPermissions: op.previewPermissions,
        session: op.session,
        revision: op.revision,
        effect: op.effect,
      })),
  )
  if (!commands.length) reject('verb.unknown', ['verb'], '등록되지 않은 동사입니다.')
  return {
    usage: 'everlight <verb> <resource> [id] [options]',
    commands,
    global: [...fields().keys(), '--help'].filter(
      (flag) =>
        (flag !== '--session' || commands.some((c) => c.session)) &&
        (flag !== '--expected-revision' || commands.some((c) => c.revision)),
    ),
  }
}

export function parseArgv(
  argv: readonly string[],
  registry: Registry,
  requestId: string,
  project = '.',
): Invocation {
  const tokens = [...argv]
  if (tokens[0] === '--version' || tokens[0] === '-V') tokens[0] = 'version'
  const helpCount =
    Number(tokens[0] === 'help') + tokens.filter((t) => t === '--help' || t === '-h').length
  if (helpCount > 1) reject('option.duplicate', ['arguments', 'help'], '도움말을 한 번만 지정하세요.')
  const showHelp = !tokens.length || helpCount === 1
  let helpTarget: string[] | undefined
  if (showHelp) {
    if (tokens[0] === 'help') tokens.shift()
    for (const flag of ['--help', '-h'])
      if (tokens.includes(flag)) tokens.splice(tokens.indexOf(flag), 1)
    helpTarget = []
    while (tokens.length && !tokens[0].startsWith('-')) helpTarget.push(tokens.shift()!)
    if (helpTarget.length > 2) reject('help.target', ['resource'], '동사와 리소스까지만 지정하세요.')
    tokens.unshift('get', 'resources')
  }
  if (!tokens[1] || tokens[1].startsWith('-')) {
    const fallback = registry.defaultKind(tokens[0])
    if (fallback) tokens.splice(1, 0, fallback)
  }
  const [verb, kind, ...rest] = tokens
  if (!verb || !kind || kind.startsWith('-'))
    reject('command.missing', ['resource'], '동사와 리소스를 지정하세요.')
  const { resource, op } = registry.resolve(verb, kind)
  const specs = fields(op)
  const values = new Map<string, unknown>()
  const positional: string[] = []
  function assign(key: string, raw: unknown) {
    if (values.has(key)) reject('option.duplicate', ['arguments', key], '중복된 옵션입니다.', { key })
    values.set(key, raw)
  }
  for (let i = 0; i < rest.length; i++) {
    const token = rest[i]
    if (!token.startsWith('-') || token === '-' || /^-\d/.test(token)) {
      positional.push(token)
      continue
    }
    const split = token.indexOf('=')
    const flag = split < 0 ? token : token.slice(0, split)
    const alias = flag.length === 2 ? flags[flag[1] as keyof typeof flags] : undefined
    const field = specs.get(alias ? flagName(alias) : flag)
    if (!field) reject('option.unknown', ['arguments', flag], '지원하지 않는 옵션입니다.', { flag })
    const { key, type } = field
    let value: unknown
    if (type === 'boolean') {
      if (split >= 0)
        reject('option.boolean', ['arguments', key], '값 없이 사용하는 옵션입니다.', { flag })
      value = true
    } else {
      const raw = split < 0 ? rest[++i] : token.slice(split + 1)
      if (!raw || (split < 0 && /^--|^-[a-zA-Z]/.test(raw)))
        reject('option.value', ['arguments', key], '옵션 값이 필요합니다.', { flag })
      if (type === 'integer' || type === 'number') {
        if (!/^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/.test(raw) || !Number.isFinite(Number(raw)))
          reject('option.number', ['arguments', key], '유한한 십진수를 입력하세요.', { flag })
        value = Number(raw)
      } else value = raw
    }
    assign(key, value)
  }
  const id = op.id ? positional.shift() : undefined
  for (const key of op.positional ?? []) if (positional.length) assign(key, positional.shift())
  if (positional.length)
    reject('argument.extra', ['arguments'], '예상하지 못한 인자입니다.', { argument: positional[0] })
  const args: Record<string, unknown> = Object.create(null)
  const global: Record<string, unknown> = Object.create(null)
  for (const [key, value] of values) (Object.hasOwn(options, key) ? global : args)[key] = value
  const g = z.strictObject(options).partial().parse(global)
  if (g.json && g.format)
    reject('option.duplicate', ['format'], '--json과 --format 중 하나만 지정하세요.')
  if (g.format === 'ndjson' && !op.stream)
    reject('format.unsupported', ['format'], '이 명령은 이벤트 스트림을 지원하지 않습니다.')
  if (g.context && g.project)
    reject('option.duplicate', ['context', 'project'], '프로젝트를 한 번만 지정하세요.')
  const command = commandSchema.parse({
    protocolVersion: '1',
    requestId: g.requestId ?? requestId,
    verb,
    resource: { kind: resource.kind, ...(id !== undefined && { id }) },
    arguments: args,
    context: {
      project: g.project ?? g.context ?? project,
      mode: 'headless',
      ...(g.session && { session: g.session }),
      ...(g.expectedRevision && { expectedRevision: g.expectedRevision }),
    },
  })
  return {
    command,
    format: g.json ? 'json' : (g.format ?? 'text'),
    timeout: g.timeout ?? 10000,
    readOnly: g.readOnly,
    help: helpTarget,
  }
}
