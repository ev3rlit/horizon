// Keep the synchronous build/Step interfaces while the child streams observations.
import { spawn } from 'node:child_process'
import { workerData } from 'node:worker_threads'
import { createInterface } from 'node:readline'
import { readFileSync } from 'node:fs'
const { port, profile } = workerData
const input = readFileSync(new URL('isolate.mjs', import.meta.url), 'utf8')
const child = spawn(
  '/usr/bin/sandbox-exec',
  [
    '-p',
    profile,
    process.execPath,
    '--permission',
    '--no-addons',
    '--disable-proto=throw',
    '--max-old-space-size=384',
    '--input-type=module',
    '-e',
    input,
  ],
  { cwd: '/', env: { PATH: '/usr/bin:/bin', LC_ALL: 'C' } },
)
let error = ''
child.stderr.on('data', (buf) => {
  if (error.length < 500) error += buf.toString().slice(0, 500)
})
child.stdin.on('error', () => {})
child.on('error', (e) => {
  error = e.message
})
const lines = createInterface({ input: child.stdout })
let bytes = 0
child.stdout.on('data', (b) => {
  if ((bytes += b.length) > 32_000_000) child.kill('SIGKILL')
})
lines.on('line', (line) => port.postMessage({ line }))
port.on('message', (message) => {
  if (message === null) child.kill('SIGKILL')
  else child.stdin.write(message + '\n')
})
port.on('close', () => child.kill('SIGKILL'))
child.on('close', (code, signal) => {
  port.postMessage({ closed: true, code, signal, error })
  port.close()
})
