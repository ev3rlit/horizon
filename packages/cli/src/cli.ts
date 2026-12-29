/**
 * Parse command line arguments and run a CLI command.
 * @module
 */
import { describeCondition } from './conditions.js'
import { stdinArgument } from './options.js'
import { readSource, inputPath, type SourceDocument } from './input.js'
import { dispatch, execute, preflight, readOnlyPermissions } from './service.js'
import { declarationJSON, serializeJSON } from './json.js'
import { declarationWriter, diagnosticPage, referenceSiteSchema } from './core-command.js'
import { stringify } from 'yaml'
import { checkFormat, help, parseArgv, type Invocation } from './argv.js'
import { parseCommand, requestIdOf } from './wire.js'
import { LocatedFailure } from './protocol.js'
import {
  bindEnvironment,
  failure,
  identifier,
  reject,
  unwrap,
  type Environment,
  type Response,
} from './protocol.js'
import type { Registry } from './registry.js'
export { help, parseArgv, type Invocation } from './argv.js'

async function textOutput(response: Response, options?: Invocation) {
  if (!response.ok) {
    const [{ diagnostics }, { captured }] = await Promise.all([
      import('./diagnostics.js'),
      import('./core-rules.js'),
    ])
    const report = diagnostics(response.error, 32)
    const lines = report.diagnostics.map(
      ({ origin, parent, branch, index, kind, code, phase, path, context, message }) => {
        const relation =
          origin === 'root'
            ? ''
            : origin === 'cause'
              ? '  cause of #' + parent
              : '  branch ' + branch + ' of #' + parent
        const label = report.diagnostics.length > 1 ? '#' + index : ''
        const values =
          context.details === undefined
            ? undefined
            : captured?.read({ kind, code, phase, path, context })
        const facts =
          values &&
          Object.entries(values)
            .map(([name, value]) => name + '=' + value)
            .join(' ')
        return [relation, label, code, phase, path.join('.'), message, facts]
          .filter(Boolean)
          .join(' · ')
          .replace(/[\x00-\x1f\x7f-\x9f]/g, ' ')
      },
    )
    const page = diagnosticPage(response.locations ?? [])
    const visible = page.entries.slice(0, 32)
    for (const item of visible) {
      const file = (item.file ?? '-').replace(/[\x00-\x1f\x7f-\x9f]/g, ' ')
      const at = [file, item.start.line, item.start.column].join(':')
      const site = item.reference && referenceSiteSchema.safeParse(item.reference)
      const fields = [at, item.match, item.code]
      if (site?.success) {
        const { access, affected, examples } = site.data
        fields.push(access, 'affected=' + affected)
        for (const entry of examples)
          fields.push(entry.subject + ' ' + entry.reason + ' ×' + entry.count)
        if (item.referenceIncomplete) fields.push('incomplete')
      }
      lines.push('  ' + fields.join(' · '))
    }
    if (page.total > visible.length)
      lines.push('  …  ' + visible.length + ' of ' + page.total + ' locations shown.')
    if (page.omitted)
      lines.push('  ' + page.entries.length + ' details retained · ' + page.omitted + ' omitted.')
    if (report.truncated || page.total > visible.length)
      lines.push('  Use --json to inspect the recorded failure.')
    return lines.join('\n')
  }
  if (options?.command.verb === 'complete' && options.command.resource.kind === 'shell')
    return (response.value as string[]).join('\n')
  if (options?.command.verb === 'version' && options.command.resource.kind === 'cli')
    return 'everlight ' + (response.value as { version: string }).version
  if (options?.help) {
    const { usage, commands, global } = response.value as ReturnType<typeof help>
    if (!options.help.length) {
      const verbs = new Map<string, string[]>()
      for (const { verb, kind } of commands) {
        if (!verbs.has(verb)) verbs.set(verb, [])
        verbs.get(verb)!.push(kind)
      }
      return [
        usage,
        '',
        ...[...verbs.keys()].sort().map((verb) => '  ' + verb.padEnd(14) + verbs.get(verb)!.join('  ')),
        '',
        'Use everlight help <verb> [resource] for options, aliases and permissions.',
        ...(global.includes('--workspace')
          ? ['Use --workspace to include optional workspace commands.']
          : []),
        ...(global.includes('--emit-command')
          ? [
              'Use --emit-command to export a command without executing it.',
              'Use everlight --request <file|-> to execute one saved command.',
            ]
          : []),
        '',
        'Options  ' + global.join(' '),
      ].join('\n')
    }
    const detailed = options.help.length === 2 || commands.length === 1
    return [
      ...commands.flatMap((c) => [
        c.usage + '  —  ' + c.summary,
        ...(detailed
          ? [
              ...(c.aliases.length ? ['  Aliases  ' + c.aliases.join(', ')] : []),
              ...(c.identifier ? ['  ID  ' + c.identifier] : []),
              '  Effect  ' + c.effect + '    Permissions  ' + c.permissions.join(', '),
              ...(c.previewPermissions ? ['  Dry run  ' + c.previewPermissions.join(', ')] : []),
              ...(c.session ? ['  --session <id> (' + c.session + ')'] : []),
              ...(c.revision
                ? ['  --expected-revision <revision>  Use the base revision from the preview.']
                : []),
              ...(c.conditions ?? []).map((condition) => '  ' + describeCondition(condition)),
              ...c.options.map(
                (o) =>
                  '  ' +
                  (o.flag === '--file' ? '-f, ' : '') +
                  o.flag +
                  (o.type === 'boolean' ? '' : ' <' + (o.choices?.join('|') ?? o.type) + '>') +
                  (o.required ? ' (required)' : '') +
                  (o.permissions ? ' (requires ' + o.permissions.join(', ') + ')' : '') +
                  (o.description ? '  ' + o.description : ''),
              ),
            ]
          : []),
      ]),
      '',
      'Options  ' + global.join(' '),
    ].join('\n')
  }
  // Folding would double every line break in a guide's code.
  return stringify(response.value, { lineWidth: 100, blockQuote: 'literal' }).trimEnd()
}
// Even a malformed invocation may have a valid correlation ID and output format.
function responseHints(argv: readonly string[], fallback: string) {
  const values = (flag: string) =>
    argv.flatMap((token, i) => {
      if (token.startsWith(flag + '=')) return [token.slice(flag.length + 1)]
      if (token === flag) return [argv[i + 1]?.startsWith('-') ? undefined : argv[i + 1]]
      return []
    })
  const ids = values('--request-id')
  const id = identifier.safeParse(ids.length === 1 ? ids[0] : null)
  const formats = values('--format')
  const format =
    argv.includes('--json') || formats.includes('json')
      ? 'json'
      : formats.includes('ndjson')
        ? 'ndjson'
        : formats.includes('yaml')
          ? 'yaml'
          : 'text'
  return { id: id.success ? id.data : fallback, format }
}
export async function runCli(
  argv: readonly string[],
  registry: Registry,
  requestId: string,
  environment: (invocation: Invocation) => Environment,
  writeLine?: (line: string) => Promise<void>,
) {
  const boundary = argv.indexOf('--')
  const hints = responseHints(boundary < 0 ? argv : argv.slice(0, boundary), requestId)
  const lines: string[] = []
  let invocation: Invocation | undefined, response: Response
  let requestSource: SourceDocument | undefined
  let correlation: string | null = hints.id
  try {
    invocation = parseArgv(argv, registry, requestId)
    const { command } = invocation
    correlation = command.requestId
    if (invocation.help)
      response = {
        ok: true,
        protocolVersion: '1',
        requestId: command.requestId,
        value: help(registry, invocation.help),
      }
    else {
      const host = environment(invocation)
      const env: Environment = {
        ...bindEnvironment(host),
        timeoutMs: Math.min(invocation.timeout, host.timeoutMs ?? Infinity),
        permissions: invocation.readOnly ? readOnlyPermissions(host) : host.permissions,
        ...(invocation.format === 'ndjson' && {
          async onEvent(event, signal) {
            if (host.onEvent) await host.onEvent(event, signal)
            signal.throwIfAborted()
            const line = serializeJSON(event) + '\n'
            if (writeLine) await writeLine(line)
            else lines.push(line)
          },
        }),
      }
      if (invocation.emitCommand) {
        const { command: canonical } = await preflight(command, env, registry)
        response = { ok: true, protocolVersion: '1', requestId: canonical.requestId, value: canonical }
      } else if (invocation.fromRequest) {
        await preflight(command, env, registry)
        const input = await readSource(env, command.arguments)
        if (command.arguments.locations === true) requestSource = input
        const payload = input.value
        const transportUsesStdin = inputPath(command.arguments) === '-'
        correlation = requestIdOf(payload)
        const target = requestSource ? input.interpret(parseCommand) : parseCommand(payload)
        const { resource, op } = registry.resolve(target.verb, target.resource.kind)
        checkFormat(invocation.format, op)
        const channel = transportUsesStdin && stdinArgument(op, target.arguments)
        if (channel)
          reject(
            'input.conflict',
            ['arguments', channel],
            '명령과 선언은 표준 입력을 공유할 수 없습니다.',
          )
        target.resource.kind = resource.kind
        // Only presentation follows the saved operation. Permissions, project,
        // subscription and stdin ownership remain bound to the transport host.
        invocation = { ...invocation, command: target }
        response = await dispatch(
          target,
          transportUsesStdin
            ? {
                ...env,
                stdinBytes: undefined,
                stdin: async () =>
                  reject(
                    'input.conflict',
                    ['arguments', 'stdin'],
                    '명령과 선언은 표준 입력을 공유할 수 없습니다.',
                  ),
              }
            : env,
          registry,
        )
      } else response = await execute(command, env, registry)
    }
  } catch (error) {
    response = failure(error, correlation)
    if (requestSource && !(error instanceof LocatedFailure) && !response.ok) {
      const { requestLocations } = await import('./requests.js')
      const locations = requestLocations(requestSource, response.error)
      if (locations.length) response = { ...response, locations }
    }
  }
  if (registry.cliPolicy && !response.ok)
    response = {
      protocolVersion: '1',
      requestId: response.requestId,
      ok: false,
      error: registry.cliPolicy.publicIssue(response.error),
    }
  const format = invocation?.format ?? hints.format
  const isJson = format === 'json'
  const ndjson = format === 'ndjson'
  if (ndjson) {
    return {
      code: response.ok ? 0 : 1,
      stdout: lines.join(''),
      stderr: response.ok
        ? ''
        : serializeJSON({
            ...response,
            observed:
              response.observed && typeof response.observed === 'object'
                ? { ...response.observed, events: undefined }
                : undefined,
          }) + '\n',
    }
  }
  if (response.ok && (invocation?.emitCommand || invocation?.command.arguments.passThrough === true)) {
    try {
      const stdout =
        format === 'yaml'
          ? unwrap(declarationWriter('yaml')(response.value))
          : declarationJSON(response.value) + '\n'
      return { code: 0, stdout, stderr: '' }
    } catch (error) {
      response = failure(error, response.requestId)
    }
  }
  const out = isJson
    ? serializeJSON(response)
    : format === 'yaml'
      ? stringify(response, { aliasDuplicateObjects: false }).trimEnd()
      : await textOutput(response, invocation)
  // Keep an accepted Live receipt intact, even when the owner ultimately rejected it.
  const liveFailure =
    response.ok &&
    invocation?.command.resource.kind === 'live' &&
    (Array.isArray(response.value)
      ? response.value.some(
          (item) => item?.error || ['rejected', 'unknown'].includes(item?.result?.status),
        )
      : !!response.value &&
        typeof response.value === 'object' &&
        'status' in response.value &&
        ['rejected', 'unknown'].includes(String(response.value.status)))
  const errorText = !response.ok && !isJson && format !== 'yaml'
  return {
    code: response.ok && !liveFailure ? 0 : 1,
    stdout: errorText ? '' : out + '\n',
    stderr: errorText ? out + '\n' : '',
  }
}
