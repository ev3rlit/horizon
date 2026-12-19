import { serializeJSON } from './json.js'
import { stringify } from 'yaml'
import { help, parseArgv, type Invocation } from './argv.js'
import { execute, failure, type Environment, type Registry, type Response } from './index.js'
export { help, parseArgv, type Invocation } from './argv.js'

function textOutput(response: Response, options?: Invocation) {
  if (!response.ok) {
    const { code, phase, path, message } = response.error
    return [code, phase, path.join('.'), message].filter(Boolean).join(' · ')
  }
  if (options?.help) {
    const result = response.value as ReturnType<typeof help>
    return [
      result.usage,
      '',
      ...result.commands.flatMap((c) => [
        c.usage + '  —  ' + c.summary,
        ...c.options.map(
          (o) =>
            '    ' +
            o.flag +
            (o.type === 'boolean' ? '' : ' <' + o.type + '>') +
            (o.required ? ' (required)' : '') +
            (o.description ? '  ' + o.description : ''),
        ),
      ]),
      '',
      'Options  ' + result.global.join(' '),
    ].join('\n')
  }
  return stringify(response.value, { lineWidth: 100 }).trimEnd()
}
export async function runCli(
  argv: readonly string[],
  registry: Registry,
  requestId: string,
  environment: (invocation: Invocation) => Environment,
  writeLine?: (line: string) => Promise<void>,
) {
  const lines: string[] = []
  let invocation: Invocation | undefined, response: Response
  try {
    invocation = parseArgv(argv, registry, requestId)
    const { command } = invocation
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
        ...host,
        timeoutMs: Math.min(invocation.timeout, host.timeoutMs ?? Infinity),
        permissions: invocation.readOnly
          ? host.permissions.filter((p) => ['read', 'filesystem', 'execute', 'preview'].includes(p))
          : host.permissions,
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
      response = await execute(command, env, registry)
    }
  } catch (error) {
    response = failure(error, invocation?.command.requestId ?? requestId)
  }
  const isJson =
    invocation?.format === 'json' ||
    argv.includes('--json') ||
    argv.includes('--format=json') ||
    argv.some((v, i) => v === '--format' && argv[i + 1] === 'json')
  const ndjson =
    invocation?.format === 'ndjson' ||
    argv.includes('--format=ndjson') ||
    argv.some((v, i) => v === '--format' && argv[i + 1] === 'ndjson')
  if (ndjson && !isJson) {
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
  const pass = response.ok && invocation?.command.arguments.passThrough === true
  const data = pass && response.ok ? response.value : response
  const out =
    isJson || (pass && invocation?.format !== 'yaml')
      ? serializeJSON(data)
      : invocation?.format === 'yaml'
        ? stringify(data).trimEnd()
        : textOutput(response, invocation)
  const errorText = !response.ok && !isJson && invocation?.format !== 'yaml'
  return {
    code: response.ok ? 0 : 1,
    stdout: errorText ? '' : out + '\n',
    stderr: errorText ? out + '\n' : '',
  }
}
