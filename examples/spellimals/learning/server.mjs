import { manifest } from './spec.ts'
import { appendFileSync, closeSync, openSync } from 'node:fs'
import { createServer } from 'node:http'
import { parseArgs } from 'node:util'
import { listenTraining } from '../../../packages/hosting-grpc/server.mjs'
import { createHost } from './host.ts'

// The display reads only the latest committed state. Its clients never participate in a batch.
async function watch(port, snapshot) {
  const display = createServer((req, res) => {
    if (req.headers.host !== '127.0.0.1:' + display.address().port) return res.writeHead(403).end()
    if (req.method !== 'GET' || req.url !== '/learning/snapshot') {
      res.writeHead(404).end()
      return
    }
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
    res.end(JSON.stringify(snapshot()))
  })
  await new Promise((resolve, reject) => {
    display.once('error', reject)
    display.listen(port, '127.0.0.1', resolve)
  })
  return {
    url: `http://127.0.0.1:${display.address().port}/learning/snapshot`,
    close: () =>
      new Promise((resolve) => {
        display.close(resolve)
        display.closeAllConnections()
      }),
  }
}

export async function serve({ port = 0, spectator = 0, records, ...options } = {}) {
  const files = []
  function writer(path) {
    const fd = openSync(path, 'wx', 0o600)
    files.push(fd)
    return (row) => appendFileSync(fd, JSON.stringify(row) + '\n')
  }

  let host, display, rpc, stopping
  function close() {
    return (stopping ??= (async () => {
      try {
        await rpc?.close()
      } finally {
        try {
          await display?.close()
          await host?.close()
        } finally {
          for (const fd of files) closeSync(fd)
        }
      }
    })())
  }
  try {
    if (records) {
      options.record = writer(records)
      options.attempt = writer(records + '.attempts.ndjson')
    }
    host = createHost(options)
    display = await watch(spectator, host.snapshot)
    rpc = await listenTraining(host.sessions, { port, maxBytes: 65536 })
    return { ...host, address: rpc.address, spectator: display.url, close }
  } catch (error) {
    await close()
    throw error
  }
}

if (import.meta.main) {
  const number = { type: 'string', default: '0' }
  const { values } = parseArgs({
    options: {
      port: number,
      spectator: number,
      drop: number,
      serial: { type: 'boolean' },
      records: { type: 'string' },
    },
  })
  const frames = process.env.EVERLIGHT_WORLD_FRAMES
  delete process.env.EVERLIGHT_WORLD_FRAMES
  const server = await serve({
    port: Number(values.port),
    spectator: Number(values.spectator),
    drop: Number(values.drop),
    serial: values.serial,
    records: values.records,
    frames: values.records && process.env.EVERLIGHT_MONITORED === '1' ? frames : undefined,
  })
  const { address, spectator } = server
  console.log(JSON.stringify({ address, spectator, specSha256: manifest().spec_sha256 }))
  for (const signal of ['SIGINT', 'SIGTERM'])
    process.once(signal, async () => {
      await server.close()
      const final = server.inspect()
      console.log(JSON.stringify(final))
      if (final.traceErrors) process.exitCode = 1
    })
}
