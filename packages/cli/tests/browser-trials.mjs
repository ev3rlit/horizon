// Exercise the installed CLI in a web host with actual module workers.
// Playwright serves only assets from this temporary build. No HTTP server.
import assert from 'node:assert/strict'
import { mkdir, readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { build } from 'vite'
import { chromium } from 'playwright'

export async function verifyBrowserTrials(dir, cli) {
  const root = join(dir, 'trial-host')
  await mkdir(root)
  const html = `<!doctype html><title>Crossings</title><script type="module">
    import { runTrials } from '../node_modules/@everlight/cli/examples/web-trials.mjs'
    let controller
    self.startTrials=(source,opts)=>{
      controller=new AbortController()
      return runTrials(source,{...opts,signal:controller.signal})
    }
    self.cancelTrials=()=>controller.abort()
  </script>`
  await writeFile(join(root, 'index.html'), html)
  await build({
    root,
    configFile: false,
    envFile: false,
    publicDir: false,
    logLevel: 'error',
    build: { target: 'es2023', outDir: 'build' },
  })
  const output = join(root, 'build')
  const files = await readdir(join(output, 'assets'))
  const worker = files.find((name) => name.startsWith('web-worker-') && name.endsWith('.js'))
  assert.ok(worker, JSON.stringify(files))
  const requestId = 'departures'
  const base = 'node_modules/@everlight/cli/examples/ferry.'
  const booking = cli([
    'create',
    'recording',
    '-f',
    base + 'game.yaml',
    '--replay',
    base + 'replay.json',
    '--frequency',
    '60000',
    '--window',
    '1001s',
  ]).value
  assert.deepEqual(booking.step, { kind: 'frequency', count: 60000, window: 1001 })
  const manifest = cli(
    [
      'create',
      'trials',
      'morning',
      '--signals',
      '["Counter.stock"]',
      '--seeds',
      '[7,3,6,15,2]',
      '--game',
      base + 'game.yaml',
      '--stdin',
    ],
    0,
    JSON.stringify(booking),
  ).value
  const source = JSON.stringify(manifest)
  const args = ['run', 'trials', '--stdin', '--request-id', requestId]
  const expected = cli(args, 0, source)
  assert.deepEqual(cli([...args, '--workers', '2'], 0, source), expected)
  const browser = await chromium.launch({
    ...(process.env.CHROMIUM_PATH
      ? { executablePath: process.env.CHROMIUM_PATH }
      : { channel: 'chrome' }),
    chromiumSandbox: true,
    headless: true,
    args: ['--disable-background-networking'],
  })
  const release = Promise.withResolvers()
  const intercept = Promise.withResolvers()
  try {
    const page = await browser.newPage({ serviceWorkers: 'block' })
    const origin = 'http://127.0.0.1:42993'
    const errors = []
    let started = 0,
      closed = 0,
      hold = false
    page.on('pageerror', (error) => errors.push(error.message))
    page.on('worker', (worker) => {
      started++
      worker.once('close', () => closed++)
    })
    await page.context().route('**/*', async (route) => {
      const url = new URL(route.request().url())
      if (url.origin !== origin) return route.abort()
      if (url.pathname === '/') return route.fulfill({ path: join(output, 'index.html') })
      const name = files.find((file) => '/assets/' + file === url.pathname)
      if (!name) return route.abort()
      if (hold && name === worker) {
        intercept.resolve()
        await release.promise
      }
      return route.fulfill({ path: join(output, 'assets', name) })
    })
    await page.goto(origin)
    await page.waitForFunction(() => typeof self.startTrials === 'function')
    const run = (workers, timeoutMs) =>
      page.evaluate(({ source, opts }) => self.startTrials(source, opts), {
        source,
        opts: { requestId, workers, timeoutMs },
      })
    assert.deepEqual(await run(), expected)
    assert.equal(started, 0)
    assert.deepEqual(await run(3), expected)
    assert.equal(started, 3)
    hold = true
    const pending = run(2)
    await Promise.race([
      intercept.promise,
      pending.then(() => assert.fail('expected an in-flight worker')),
    ])
    await page.evaluate(() => self.cancelTrials())
    const cancelled = await pending
    assert.equal(cancelled.error.code, 'task.cancelled')
    assert.equal(cancelled.observed, undefined)
    const timed = await run(2, 10)
    assert.equal(timed.error.code, 'task.timeout')
    assert.equal(timed.observed, undefined)
    hold = false
    release.resolve()
    assert.deepEqual(await run(2), expected)
    const deadline = Date.now() + 5000
    while (page.workers().length && Date.now() < deadline)
      await new Promise((resolve) => setTimeout(resolve, 20))
    assert.deepEqual(errors, [])
    assert.equal(page.workers().length, 0)
    assert.equal(started, closed)
    return {
      started,
      closed,
      rows: expected.value.length,
      cancelled: cancelled.error.code,
      timeout: timed.error.code,
    }
  } finally {
    release.resolve()
    await browser.close()
  }
}
