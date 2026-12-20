// Bundle this module in an installed project. The sender supplies a closed
// set of [name, text or Uint8Array] pairs. There is no fallback to fetch.
import { createRegistry, execute } from '@everlight/cli'

const registry = createRegistry()
self.onmessage = async ({ data: { command, files } }) => {
  const documents = new Map(files)
  const response = await execute(
    command,
    {
      project: '.',
      permissions: ['read', 'execute', 'preview', 'filesystem'],
      async read(name) {
        const content = documents.get(name)
        if (typeof content !== 'string') throw new Error('Unknown document')
        return content
      },
      async readBinary(name) {
        const content = documents.get(name)
        if (!(content instanceof Uint8Array)) throw new Error('Unknown binary file')
        return content
      },
    },
    registry,
  )
  self.postMessage(response)
}
