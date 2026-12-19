// Run inside a consumer project after examples/walkthrough.sh.
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import { createRegistry, execute, operation } from '@everlight/cli'
import { parseArgv } from '@everlight/cli/cli'
import { localEnvironment } from '@everlight/cli/node'

const project = process.argv[2]
if (!project) throw new Error('Pass the directory printed by walkthrough.sh')
const env = localEnvironment(project, { permissions: ['read', 'filesystem', 'execute'] })
const registry = createRegistry()
const saved = JSON.parse(await readFile(join(project, 'scout.command.json'), 'utf8'))
const response = await execute(saved, env, registry)
if (!response.ok) throw new Error(response.error.code)

// Station labels come from this trusted host. No file or module path comes from users.
const labels = new Map([['summit', 'Summit Camp']])
const remove = registry.register({
  kind: 'station',
  aliases: ['stations'],
  summary: 'Forecast stations',
  identifiers: () => [...labels.keys()],
  operations: [
    operation({
      verb: 'get',
      effect: 'read',
      permissions: ['read'],
      summary: 'List station labels',
      args: z.strictObject({ prefix: z.string().optional() }),
      result: z.array(z.strictObject({ id: z.string(), label: z.string() })),
      run: (_, { prefix = '' }) =>
        [...labels].filter(([id]) => id.startsWith(prefix)).map(([id, label]) => ({ id, label })),
    }),
  ],
})
try {
  const { command } = parseArgv(['get', 'stations', '--prefix', 'sum'], registry, 'forecast-01', project)
  const stations = await execute(command, env, registry)
  if (!stations.ok) throw new Error(stations.error.code)
  console.log(
    JSON.stringify({
      requestId: response.requestId,
      speed: response.value.status.values.speed,
      stations: stations.value,
    }),
  )
} finally {
  remove()
}
