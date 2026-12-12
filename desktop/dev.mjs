import { createServer } from 'vite'
import electron from 'electron'
import { spawn } from 'node:child_process'
const server = await createServer({ server: { host: '127.0.0.1', strictPort: true, port: 5173 } })
await server.listen()
server.printUrls()
const switches = process.argv.includes('--software') ? ['--enable-unsafe-swiftshader'] : []
const args = process.argv.slice(2).filter((x) => x !== '--software')
const child = spawn(electron, [...switches, '.', '--astra-dev', ...args], { stdio: 'inherit' })
child.on('exit', async (code) => {
  await server.close()
  process.exitCode = code ?? 0
})
process.on('SIGINT', () => child.kill())
process.on('SIGTERM', () => child.kill())
