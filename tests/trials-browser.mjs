import assert from 'node:assert/strict'
import { build } from 'vite'
import { chromium } from 'playwright'
import { join, resolve } from 'node:path'
import { mkdir, readdir, writeFile } from 'node:fs/promises'
import { compileTrials } from '../dist/core/trials/index.js'
import { manifest } from './trials-fixture.mjs'

const root = resolve(process.env.OUT ?? 'artifacts/engine/trials-browser')
await mkdir(root, { recursive: true })
await writeFile(
  join(root, 'index.html'),
  `<!doctype html><title>Harbor</title>
<script type="module">
import { compileTrials } from 'everlight-engine/trials'
import { webWorkers } from 'everlight-engine/trials/web'
globalThis.survey=(input,width)=>{
  const controller=new AbortController()
  globalThis.stopSurvey=()=>controller.abort()
  const plan=compileTrials(input)
  return width ? plan.dispatch(webWorkers(width),{signal:controller.signal}) : plan.run()
}
</script>`,
)
await build({ root, configFile: false, logLevel: 'error', build: { target: 'es2023', outDir: 'build' } })
const files = await readdir(join(root, 'build', 'assets'))
const worker = files.find((file) => file.startsWith('web-worker-') && file.endsWith('.js'))
assert.ok(worker, JSON.stringify(files))
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH,
  chromiumSandbox: true,
})
try {
  const ctx = await browser.newContext({ serviceWorkers: 'block' })
  const page = await ctx.newPage()
  const errors = []
  let count = 0,
    closed = 0,
    mode = 'normal'
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('worker', (w) => {
    count++
    w.once('close', () => closed++)
  })
  const origin = 'http://127.0.0.1:45891'
  const started = Promise.withResolvers(),
    release = Promise.withResolvers()
  await ctx.route('**/*', async (route) => {
    const url = new URL(route.request().url())
    if (url.origin !== origin) return route.abort()
    if (url.pathname === '/') return route.fulfill({ path: join(root, 'build', 'index.html') })
    if (url.pathname === '/assets/' + worker) {
      if (mode === 'blocked') {
        started.resolve()
        await release.promise
      }
      if (mode === 'bad')
        return route.fulfill({
          contentType: 'text/javascript',
          body: 'self.onmessage=()=>self.postMessage({ok:true,value:[]})',
        })
      if (mode === 'unavailable') return route.fulfill({ status: 503, body: '' })
    }
    const asset = files.find((file) => url.pathname === '/assets/' + file)
    if (!asset) return route.abort()
    return route.fulfill({ path: join(root, 'build', 'assets', asset) })
  })
  await page.goto(origin)
  await page.waitForFunction(() => typeof globalThis.survey === 'function')
  const run = (width) =>
    page.evaluate(([input, width]) => globalThis.survey(input, width), [manifest, width])
  const expected = compileTrials(manifest).run()
  assert.deepEqual(await run(0), expected)
  assert.equal(count, 0)
  assert.deepEqual(await run(3), expected)
  assert.equal(count, 3)
  mode = 'blocked'
  const waiting = run(2)
  await Promise.race([started.promise, waiting.then(() => assert.fail('worker did not start'))])
  await page.evaluate(() => globalThis.stopSurvey())
  assert.equal((await waiting).error.code, 'task.cancelled')
  release.resolve()
  for (const [injection, code] of [
    ['unavailable', 'trial.worker'],
    ['bad', 'trial.response'],
  ]) {
    mode = injection
    assert.equal((await run(2)).error.code, code)
  }
  mode = 'normal'
  assert.deepEqual(await run(4), expected)
  const end = Date.now() + 5000
  while (page.workers().length && Date.now() < end)
    await new Promise((resolve) => setTimeout(resolve, 10))
  assert.equal(page.workers().length, 0)
  assert.equal(closed, count)
  assert.deepEqual(errors, [])
  const proof = {
    runs: manifest.runs.length,
    worker,
    count,
    closed,
    errors,
    cancel: true,
    loadFailure: true,
    badReply: true,
  }
  await writeFile(join(root, 'results.json'), JSON.stringify(proof, null, 2))
  console.log(proof)
} finally {
  await browser.close()
}
