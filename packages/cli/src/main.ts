import { randomUUID } from 'node:crypto'
import { runCli } from './cli.js'
import { createRegistry } from './index.js'
import { localEnvironment, readStdin } from './node.js'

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
  const result = await runCli(
    process.argv.slice(2),
    createRegistry(),
    randomUUID(),
    ({ command, timeout }) =>
      localEnvironment(command.context.project, {
        signal: controller.signal,
        stdin: () => readStdin(timeout, controller.signal),
      }),
    writeLine,
  )
  if (result.stdout) process.stdout.write(result.stdout)
  if (result.stderr) process.stderr.write(result.stderr)
  process.exitCode = result.code
} finally {
  process.off('SIGINT', cancel)
  process.off('SIGTERM', cancel)
}
