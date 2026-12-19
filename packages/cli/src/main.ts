import { randomUUID } from 'node:crypto'
import { runCli } from './cli.js'
import { createRegistry } from './index.js'
import { localEnvironment, readStdin } from './node.js'

const result = await runCli(
  process.argv.slice(2),
  createRegistry(),
  randomUUID(),
  ({ command, timeout }) =>
    localEnvironment(command.context.project, { stdin: () => readStdin(process.stdin, timeout) }),
)
if (result.stdout) process.stdout.write(result.stdout)
if (result.stderr) process.stderr.write(result.stderr)
process.exitCode = result.code
