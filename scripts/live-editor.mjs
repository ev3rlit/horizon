import { createServer } from 'vite'
import { parseArgs } from 'node:util'
import { readFile } from 'node:fs/promises'
import { readModelProjectSync } from 'everlight-engine/authoring'
import { startLiveHost } from './live-host.mjs'

const {
  values: { profile, port, api, model: requested, open, assembled },
} = parseArgs({
  options: {
    profile: { type: 'string', default: 'canvas' },
    model: { type: 'string' },
    assembled: { type: 'boolean', default: false },
    open: { type: 'string' },
    port: { type: 'string', default: '5743' },
    api: { type: 'string', default: 'webgpu' },
  },
})
if (
  !['canvas', 'editor-game'].includes(profile) ||
  !['webgpu', 'webgl2'].includes(api) ||
  !/^[1-9]\d{0,4}$/.test(port) ||
  Number(port) > 65535
)
  throw Error('Expected --profile canvas|editor-game --api webgpu|webgl2 --port 1..65535')
const origin = 'http://127.0.0.1:' + port
// The local operator supplies a package at startup. No RPC accepts a filesystem path.
let project
if (open !== undefined) {
  const loaded = readModelProjectSync({ packageText: await readFile(open, 'utf8') })
  if (!loaded.ok) throw Error(loaded.error.code)
  project = loaded.value
}
const model = requested ?? project?.root.id ?? 'talus'
const host = await startLiveHost({
  profile,
  model,
  assembled,
  project,
  origin,
  listen: process.platform === 'win32' ? ['http', 'ws'] : ['http', 'ws', 'unix'],
})
process.env.LIVE_SESSION = host.file
process.env.LIVE_PROFILE = profile
process.env.LIVE_MODEL = model
let vite, closing
function close() {
  return (closing ??= (async () => {
    try {
      await vite?.close()
    } finally {
      await host.close()
    }
  })())
}
try {
  vite = await createServer({
    configFile: 'packages/editor/vite.config.ts',
    // Vite handles SIGTERM itself. Its exit must await the descriptor and socket cleanup.
    plugins: [
      {
        name: 'live-runtime-lifetime',
        async closeServer({ reason }) {
          if (reason !== 'restart') await host.close()
        },
      },
    ],
    server: { host: '127.0.0.1', port: Number(port), strictPort: true },
  })
  await vite.listen()
  const sample = profile === 'canvas' ? 'live-canvas' : 'live-editor'
  console.log(origin + '/?sample=' + sample + '&api=' + api + '\nSESSION=' + host.file)
  process.once('SIGINT', close)
} catch (error) {
  await close()
  throw error
}
