/** Optional terminal diagnostic. Target only the GPU process of the guarded test browser. */
import { randomUUID } from 'node:crypto'
import { spawn } from 'node:child_process'
import type { Browser } from 'playwright'

function processRun(tool: string, args: string[], timeout: number) {
  const child = spawn(tool, args, { timeout, stdio: ['ignore', 'pipe', 'pipe'] })
  const lines: string[] = []
  child.stdout.on('data', (chunk) => lines.push(String(chunk)))
  child.stderr.on('data', (chunk) => lines.push(String(chunk)))
  const done = new Promise<{ status: number | null; log: string }>((resolve) => {
    child.on('error', (e) => lines.push(String(e)))
    child.on('close', (status) => resolve({ status, log: lines.join('') }))
  })
  return { child, done }
}
export async function traceControl(browser: Browser, output: string, control: () => Promise<unknown>) {
  if (process.platform !== 'darwin' || process.env.MOTION_METAL_TRACE !== '1')
    return { control: await control(), trace: 'disabled' }
  const session = await browser.newBrowserCDPSession()
  const { processInfo } = await session.send('SystemInfo.getProcessInfo').finally(() => session.detach())
  const gpu = processInfo.filter((p) => p.type.toLowerCase() === 'gpu')
  if (gpu.length !== 1 || !(gpu[0].id > 0))
    return { control: await control(), trace: 'no unique GPU process' }
  const pid = gpu[0].id
  const name = 'com.everlight.motion.' + randomUUID()
  const listener = processRun('notifyutil', ['-1', name], 15000)
  const recording = processRun(
    'xcrun',
    [
      'xctrace',
      'record',
      '--template',
      'Metal System Trace',
      '--attach',
      String(pid),
      '--output',
      output,
      '--time-limit',
      '4s',
      '--notify-tracing-started',
      name,
    ],
    24000,
  )
  try {
    const signal = await Promise.race([
      recording.done.then(() => false),
      listener.done.then((r) => r.status === 0),
    ])
    const from = Date.now()
    const result = await control()
    const through = Date.now()
    return { control: result, trace: { signal, from, through, pid, ...(await recording.done) } }
  } finally {
    if (listener.child.exitCode === null) listener.child.kill()
    await recording.done
  }
}
