import { parentPort, threadId } from 'node:worker_threads'
import type { Request } from './pool-resident.js'

// Register before resolving TypeScript sources written with ESM .js specifiers.
// The compiled package never loads the development-only loader.
if (import.meta.url.endsWith('.ts')) (await import('tsx/esm/api')).register()
const { resident } = await import('./pool-resident.js')
const owner = resident(threadId)
const port = parentPort!
port.on('message', (request: Request) => port.postMessage(owner.run(request)))
port.on('close', () => owner.close())
