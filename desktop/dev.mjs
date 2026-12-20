import { createServer } from 'vite'
import electron from 'electron'
import { spawn } from 'node:child_process'
import { entry } from './entry.cjs'
const args = ['--everlight-dev', ...process.argv.slice(2)]
const { configFile, port } = entry(args, false)
const server = await createServer({
  configFile,
  server: { host: '127.0.0.1', strictPort: true, port },
})
await server.listen()
server.printUrls()
const child = spawn(electron, ['.', ...args], { stdio: 'inherit' })
child.on('error', async (error) => {
  console.error(error.message)
  await server.close()
  process.exitCode = 1
})
child.on('exit', async (code) => {
  await server.close()
  process.exitCode = code ?? 0
})
process.on('SIGINT', () => child.kill())
process.on('SIGTERM', () => child.kill())
