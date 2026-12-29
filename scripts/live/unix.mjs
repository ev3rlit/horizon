import { createServer } from 'node:net'
import { once } from 'node:events'
import { link, lstat, unlink } from 'node:fs/promises'
import { randomBytes } from 'node:crypto'
import { join } from 'node:path'
import { bindLines } from './stdio.mjs'
import { unavailable } from './descriptor.mjs'

/** Publish a separate link so Node's automatic unlink cannot delete a replaced public socket. */
export async function bindUnix(host, directory) {
  if (process.platform === 'win32') throw unavailable('live.transportUnsupported')
  const name = 'rpc.sock'
  const path = join(directory, name)
  const privatePath = join(directory, randomBytes(6).toString('hex'))
  if (Buffer.byteLength(privatePath) > 103) throw unavailable('live.transportUnsupported')
  const server = createServer((socket) => void bindLines(host, 'unix', socket, socket))
  server.listen(privatePath)
  await once(server, 'listening')
  let owner
  try {
    owner = await lstat(privatePath)
    await link(privatePath, path)
  } catch (error) {
    server.close()
    throw error
  }
  return {
    name,
    async close() {
      await new Promise((resolve) => server.close(resolve))
      const entry = await lstat(path).catch(() => undefined)
      if (entry?.isSocket() && entry.dev === owner.dev && entry.ino === owner.ino) await unlink(path)
    },
  }
}
