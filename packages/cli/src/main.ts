import { connectLive } from '../../../scripts/live/client.mjs'
import { randomUUID } from 'node:crypto'
import { playerRegistry } from './interface.js'
import { runCli } from './cli.js'
import { Registry } from './registry.js'
import { createInterfaceRegistry, type InterfaceExchange } from './interface.js'

const controller = new AbortController()
function cancel() {
  controller.abort()
}
process.once('SIGINT', cancel)
process.once('SIGTERM', cancel)
process.stdout.on('error', () => {
  process.exitCode = 1
  cancel()
})
function writeLine(line: string) {
  return new Promise<void>((resolve, reject) => {
    process.stdout.write(line, (error) => (error ? reject(error) : resolve()))
  })
}
// A fork has exactly one owner, one operation and one response. The player can
// neither select a peer nor provide an alternate transport through argv/stdin.
const exchange: InterfaceExchange = (request, { signal, timeoutMs }) =>
  new Promise<unknown>((resolve) => {
    function finish(reply?: unknown) {
      clearTimeout(timer)
      process.off('message', finish)
      process.off('disconnect', unavailable)
      signal?.removeEventListener('abort', unavailable)
      resolve(reply)
    }
    function unavailable() {
      finish()
    }
    const timer = setTimeout(unavailable, timeoutMs)
    if (signal?.aborted || !process.connected || !process.send) return unavailable()
    process.once('message', finish)
    process.once('disconnect', unavailable)
    signal?.addEventListener('abort', unavailable)
    try {
      process.send(request, (error: Error | null) => {
        if (error) unavailable()
      })
    } catch {
      unavailable()
    }
  })

// The authenticated child has no project or filesystem. Keep its startup
// independent of project registry construction, including optional tools.
async function projectRegistry(withWorkspace: boolean) {
  const { createRegistry } = await import('./index.js')
  return withWorkspace
    ? createRegistry(...(await import('./workspace.js')).workspaceResources)
    : createRegistry()
}

try {
  const argv = process.argv.slice(2)
  const player = typeof process.send === 'function'
  if (argv[0] === 'cinematic' && !player && process.env.EVERLIGHT_INTERFACE_CHANNEL !== '1') {
    const adapter = await import('./cinematic.js').catch((error: NodeJS.ErrnoException) => {
      if (
        error.code === 'ERR_MODULE_NOT_FOUND' &&
        error.message.includes('@everlight/cinematic-production')
      )
        return undefined
      throw error
    })
    const result = adapter
      ? await adapter.cinematicCommand(argv.slice(1), controller.signal)
      : {
          ok: false,
          error: {
            kind: 'rejection',
            code: 'cine.missing',
            phase: 'runtime',
            path: ['adapter'],
            context: { package: '@everlight/cinematic-production' },
          },
        }
    await writeLine(JSON.stringify(result) + '\n')
    process.exitCode = result.ok ? 0 : 1
  } else {
    const withWorkspace = argv.includes('--workspace')
    const local = player ? undefined : await import('./node.js')
    // An explicit bound channel has a different request schema. It never falls back
    // to a workspace, an unbound resource or another owner's IPC protocol.
    const bound = process.env.EVERLIGHT_INTERFACE_CHANNEL === '1'
    // An explicit verb + live invocation has one resource. Discovery, request
    // envelopes and workspace extensions still resolve against the full registry.
    const directLive =
      argv[1] === 'live' &&
      !withWorkspace &&
      argv[0] !== 'help' &&
      !argv[0].startsWith('-') &&
      !argv.includes('--help') &&
      !argv.includes('-h')
    const registry = bound
      ? playerRegistry(
          ...(player && process.connected
            ? (await import('./live-interface.js')).interfaceResources()
            : []),
        )
      : player
        ? createInterfaceRegistry(exchange)
        : directLive
          ? new Registry()
          : await projectRegistry(withWorkspace)
    if (!bound && !player && argv.some((token) => token === 'live-world' || token === 'live-worlds'))
      registry.register((await import('./live-world.js')).liveWorldResource())
    if (!bound && !player && argv.includes('live'))
      registry.register((await import('./live.js')).liveResource(connectLive))
    const result = await runCli(
      argv,
      registry,
      randomUUID(),
      ({ command, timeout }) => {
        if (!local)
          return {
            project: '.',
            permissions: ['read', 'control'],
            signal: controller.signal,
            read: async () => {
              throw Error('Files are unavailable on player connections')
            },
          }
        const maxInputBytes =
          process.env.EVERLIGHT_MAX_INPUT_BYTES === undefined
            ? undefined
            : Number(process.env.EVERLIGHT_MAX_INPUT_BYTES)
        const host = local.localEnvironment(command.context.project, {
          maxInputBytes,
          signal: controller.signal,
          stdin: () => local.readStdin(timeout, controller.signal, maxInputBytes),
          stdinBytes: local.readStdinBytes,
        })
        return withWorkspace ? { ...host, permissions: [...host.permissions, 'workspace'] } : host
      },
      writeLine,
    )
    if (result.stdout) process.stdout.write(result.stdout)
    if (result.stderr) process.stderr.write(result.stderr)
    process.exitCode = result.code
  }
} finally {
  if (process.connected && process.env.EVERLIGHT_INTERFACE_CHANNEL === '1') process.disconnect?.()
  process.off('SIGINT', cancel)
  process.off('SIGTERM', cancel)
}
