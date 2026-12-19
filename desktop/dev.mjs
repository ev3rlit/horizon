import { createServer } from 'vite'
import electron from 'electron'
import { spawn } from 'node:child_process'
const server = await createServer({ server: { host: '127.0.0.1', strictPort: true, port: 5173 } })
await server.listen()
server.printUrls()
const child = spawn(electron, ['.', '--everlight-dev', ...process.argv.slice(2)], { stdio: 'inherit' })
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
