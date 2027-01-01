import { z } from 'zod'
import { structuredArgument } from './input.js'
import { reject, type Command } from './protocol.js'
import { parseCommand } from './wire.js'
import { jsonSchema, type Operation, type Registry } from './registry.js'

import { fields, flagName, options, flags } from './options.js'
export { flagName } from './options.js'
type Format = z.infer<typeof options.format>
export type Invocation = {
  command: Command
  format: Format
  timeout: number
  help?: string[]
  readOnly?: boolean
  emitCommand?: boolean
  fromRequest?: boolean
}

export function checkFormat(format: Format | undefined, op: Operation) {
  if (format === 'ndjson' && !op.stream)
    reject('format.unsupported', ['format'], '이 명령은 이벤트 스트림을 지원하지 않습니다.')
}

export function usage(kind: string, op: Operation) {
  const id = op.id === 'required' ? ' <id>' : op.id ? ' [id]' : ''
  const positional = (op.positional ?? []).map((key) => ' <' + key + '>').join('')
  const resource = op.defaultResource ? ' [' + kind + ']' : ' ' + kind
  return (
    'everlight ' + op.verb + resource + id + positional + (op.tail ? ' -- <' + op.tail + '...>' : '')
  )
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
        ...(op.id &&
          (op.identifier ?? r.identifier)?.description && {
            identifier: (op.identifier ?? r.identifier)?.description,
          }),
        summary: op.summary,
        aliases: r.aliases ?? [],
        ...(op.conditions && { conditions: op.conditions }),
        options: [...fields(op)]
          .filter(([, f]) => Object.hasOwn(op.args.shape, f.key))
          .map(([flag, f]) => ({
            flag,
            permissions: op.argumentPermissions?.[f.key],
            type: f.type,
            choices: jsonSchema(f.schema).enum,
            description: f.schema.description ?? jsonSchema(f.schema).description ?? '',
            required: !f.schema.safeParse(undefined).success,
          })),
        permissions: op.permissions,
        previewPermissions: op.previewPermissions,
        argumentPermissions: op.argumentPermissions,
        session: op.session,
        revision: op.revision,
        effect: op.effect,
      })),
  )
  if (!commands.length) reject('verb.unknown', ['verb'], '등록되지 않은 동사입니다.')
  return {
    usage: 'everlight <verb> <resource> [id] [options]',
    commands,
    global:
      registry.cliPolicy?.globalFlags ??
      [...fields().keys(), '--help'].filter(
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
  const boundary = argv.indexOf('--')
  const tail = boundary < 0 ? undefined : argv.slice(boundary + 1)
  const tokens = boundary < 0 ? [...argv] : argv.slice(0, boundary)
  // The standalone --request transport stays reserved. In spatial commands
  // the request document is the resource's ordinary --file operand.
  if (tokens[1] === 'spatial' && ['analyze', 'compare'].includes(tokens[0])) {
    for (let i = 2; i < tokens.length; i++) tokens[i] = tokens[i].replace(/^--request(?==|$)/, '--file')
  }
  const fromRequest = tokens[0] === '--request' || tokens[0]?.startsWith('--request=')
  // --request is a transport, never a dispatchable operation. Reuse the
  // validate command input contract to select the project and read one file.
  if (fromRequest) {
    const first = tokens.shift()!
    tokens.unshift('validate', 'command', '--file' + first.slice('--request'.length))
  }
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
    tokens.unshift(...(registry.cliPolicy?.helpCommand ?? ['get', 'resources']))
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
  if (registry.cliPolicy) {
    for (const flag of fields().keys())
      if (!registry.cliPolicy.globalFlags.includes(flag)) specs.delete(flag)
  }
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
    if (!field && flag === '--session' && registry.cliPolicy && !op.session)
      reject('context.session', ['context', 'session'], '연결된 실행의 세션은 바꿀 수 없습니다.')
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
      if (field.schema.meta()?.['x-everlight-repeat']) {
        const sequence = (values.get(key) ?? []) as string[]
        sequence.push(raw)
        values.set(key, sequence)
        continue
      }
      if (type === 'integer' || type === 'number') {
        if (!/^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/.test(raw) || !Number.isFinite(Number(raw)))
          reject('option.number', ['arguments', key], '유한한 십진수를 입력하세요.', { flag })
        value = Number(raw)
      } else if (type === 'object' || type === 'array' || type === 'json')
        value = structuredArgument(raw, key)
      else value = raw
    }
    assign(key, value)
  }
  if (tail) {
    if (op.tail) assign(op.tail, tail)
    else positional.push(...tail)
  }
  const id = op.id ? positional.shift() : undefined
  for (const key of op.positional ?? []) if (positional.length) assign(key, positional.shift())
  if (positional.length)
    reject('argument.extra', ['arguments'], '예상하지 못한 인자입니다.', { argument: positional[0] })
  const args: Record<string, unknown> = Object.create(null)
  const global: Record<string, unknown> = Object.create(null)
  for (const [key, value] of values) (Object.hasOwn(options, key) ? global : args)[key] = value
  const g = z.strictObject(options).partial().parse(global)
  if (fromRequest && (g.requestId || g.emitCommand || showHelp || args.passThrough || args.stdin))
    reject(
      'option.conflict',
      ['arguments'],
      '--request는 별도 명령 ID나 중복된 입력·출력 옵션을 받지 않습니다.',
    )
  if (g.emitCommand && (showHelp || g.format === 'ndjson'))
    reject(
      'option.conflict',
      ['arguments', 'emitCommand'],
      '명령 선언에는 도움말 또는 스트림 출력을 지정할 수 없습니다.',
    )
  if (g.json && g.format)
    reject('option.duplicate', ['format'], '--json과 --format 중 하나만 지정하세요.')
  // For --request, only the operation in the supplied envelope knows whether it streams.
  if (!fromRequest) checkFormat(g.format, op)
  if (g.context && g.project)
    reject('option.duplicate', ['context', 'project'], '프로젝트를 한 번만 지정하세요.')
  const command = parseCommand({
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
    emitCommand: g.emitCommand,
    fromRequest,
    help: helpTarget,
  }
}
