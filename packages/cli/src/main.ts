import { randomUUID } from 'node:crypto'
import { runCli } from './cli.js'
import { createRegistry } from './index.js'
import { localEnvironment, readStdin, readStdinBytes } from './node.js'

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
try {
  const argv = process.argv.slice(2)
  const withWorkspace = argv.includes('--workspace')
  const registry = withWorkspace
    ? createRegistry(...(await import('./workspace.js')).workspaceResources)
    : createRegistry()
  if (argv.some((token) => token === 'live-world' || token === 'live-worlds'))
    registry.register((await import('./live-world.js')).liveWorldResource())
  const result = await runCli(
    argv,
    registry,
    randomUUID(),
    ({ command, timeout }) => {
      const maxInputBytes =
        process.env.EVERLIGHT_MAX_INPUT_BYTES === undefined
          ? undefined
          : Number(process.env.EVERLIGHT_MAX_INPUT_BYTES)
      const host = localEnvironment(command.context.project, {
        maxInputBytes,
        signal: controller.signal,
        stdin: () => readStdin(timeout, controller.signal, maxInputBytes),
        stdinBytes: readStdinBytes,
      })
      return withWorkspace ? { ...host, permissions: [...host.permissions, 'workspace'] } : host
    },
    writeLine,
  )
  if (result.stdout) process.stdout.write(result.stdout)
  if (result.stderr) process.stderr.write(result.stderr)
  process.exitCode = result.code
} finally {
  process.off('SIGINT', cancel)
  process.off('SIGTERM', cancel)
}
