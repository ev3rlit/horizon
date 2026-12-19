// Browser entry for a Vite application. The host selects the installed
// worker module. The entire, immutable JSON or YAML document is supplied as text.
import { createRegistry, execute } from '@everlight/cli'
import { webWorkers } from 'everlight-engine/trials/web'

const registry = createRegistry()

export function runTrials(documentText, { requestId, workers, signal, timeoutMs = 10000 }) {
  const command = {
    protocolVersion: '1',
    requestId,
    context: { project: '.', mode: 'headless' },
    verb: 'run',
    resource: { kind: 'trials' },
    arguments: { stdin: true, ...(workers !== undefined && { workers }) },
  }
  return execute(
    command,
    {
      project: '.',
      permissions: ['read', 'execute', 'filesystem'],
      signal,
      timeoutMs,
      trialPool: webWorkers,
      async stdin() {
        return documentText
      },
      async read() {
        throw new Error('Supply one complete trial document')
      },
    },
    registry,
  )
}
