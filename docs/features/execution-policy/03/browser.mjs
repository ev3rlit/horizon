import { createServer } from 'node:http'
import { existsSync, readFileSync } from 'node:fs'
import { join, extname } from 'node:path'
import assert from 'node:assert/strict'
import { chromium } from 'playwright'

const dir = join(readFileSync('dist/policy-03/directory', 'utf8'), 'web')
const lab = process.env.WORLD_OUTDIR || 'dist/policy-03/lab'
const mime = {
  '.css': 'text/css',
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
}
const chrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const result = {}
const server = createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost')
  if (url.searchParams.has('isolate') || url.pathname === '/worker.mjs') {
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin')
    res.setHeader('Cross-Origin-Embedder-Policy', 'require-corp')
  }
  res.setHeader('Cache-Control', 'no-store')
  if (url.pathname === '/') {
    res.setHeader('Content-Type', 'text/html')
    return res.end('<!doctype html><link rel="icon" href="data:,"><title>Execution Policy P4</title>')
  }
  if (!/^\/[a-zA-Z0-9-]+\.(mjs|js|css|html)$/.test(url.pathname)) return res.writeHead(404).end()
  const name = url.pathname.slice(1)
  const file = join(name.endsWith('.mjs') ? dir : lab, name)
  if (!existsSync(file)) return res.writeHead(404).end()
  res.setHeader('Content-Type', mime[extname(name)])
  res.end(readFileSync(file))
})
await new Promise((resolve, reject) => server.on('error', reject).listen(0, '127.0.0.1', resolve))
let browser
try {
  const address = 'http://127.0.0.1:' + server.address().port + '/'
  browser = await chromium.launch({
    chromiumSandbox: true,
    executablePath: process.env.CHROMIUM_PATH ?? (existsSync(chrome) ? chrome : undefined),
  })
  result.version = browser.version()
  for (const isolate of [false, true]) {
    const page = await browser.newPage()
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    await page.goto(address + (isolate ? '?isolate' : ''))
    await page.bringToFront()
    const record = await page.evaluate(async (iso) => {
      if (!isSecureContext || document.hidden || crossOriginIsolated !== iso) throw Error('environment')
      const trace = []
      let created = 0,
        terminated = 0
      // Observe packets only. Forward the unmodified messages to native Workers.
      globalThis.Worker = class extends Worker {
        constructor(...args) {
          super(...args)
          this.id = ++created
          this.addEventListener('message', (e) => this.record('receive', e.data))
        }
        record(op, p) {
          const { phase, leaseId, ownerGeneration, slot, request } = p.header
          trace.push({ op, worker: this.id, phase, leaseId, ownerGeneration, slot, request })
        }
        postMessage(data, ...args) {
          this.record('send', data)
          super.postMessage(data, ...args)
        }
        terminate() {
          terminated++
          super.terminate()
        }
      }
      const client = await import('/client.mjs')
      const report = { isolated: crossOriginIsolated, logical: navigator.hardwareConcurrency }
      for (const reuse of [true, false]) {
        const begin = created,
          offset = trace.length
        const counts = await client.lifetime(reuse)
        const packets = trace.slice(offset)
        const sends = packets.filter((r) => r.op === 'send')
        const events = (phase) => sends.filter((r) => r.phase === phase)
        const installs = events('install')
        const replies = new Set(
          packets.filter((p) => p.op === 'receive').map((p) => JSON.stringify({ ...p, op: 'send' })),
        )
        if (
          created - begin !== counts.launched ||
          created !== terminated ||
          sends.some((p) => !replies.has(JSON.stringify(p))) ||
          installs.length !== 32 ||
          new Set(installs.map((p) => p.leaseId)).size !== 16 ||
          new Set(installs.map((p) => p.slot + '/' + p.ownerGeneration)).size !== 32 ||
          events('release').length !== 32 ||
          events('run').length !== 512
        )
          throw Error(
            JSON.stringify({
              counts,
              created,
              terminated,
              first: packets.slice(0, 4),
              runs: events('run').length,
            }),
          )
        report[reuse ? 'reuse' : 'fresh'] = {
          ...counts,
          installs: installs.length,
          runAcknowledgements: events('run').length,
          releases: events('release').length,
        }
      }
      report.integration = await client.integration()
      if (created !== terminated) throw Error('unreleased worker')
      const supported = window.Worker
      try {
        window.Worker = undefined
        report.withoutWorker = await client.withoutWorker()
      } finally {
        window.Worker = supported
      }
      return { ...report, created, terminated }
    }, isolate)
    assert.deepEqual(errors, [])
    result[isolate ? 'isolated' : 'ordinary'] = record
    console.error('checked', isolate ? 'isolated' : 'ordinary', record.created)
    await page.close()
  }
  result.lab = {}
  for (const [options, expected] of [
    ['', 'serial'],
    ['?workers=4', 'resident'],
    ['?policy=auto', 'resident'],
    ['?policy=auto&workers=4', 'invalid'],
  ]) {
    const page = await browser.newPage()
    const errors = []
    page.on('pageerror', (e) => {
      errors.push(e.message)
      console.error(e.message)
    })
    let created = 0
    page.on('worker', () => created++)
    await page.goto(address + 'lab.html' + options)
    await page.waitForSelector('body[data-execution]', { state: 'attached', timeout: 25000 })
    const data = await page.evaluate(() => ({ ...document.body.dataset }))
    assert.equal(data.execution, expected)
    if (expected === 'invalid') {
      assert.match(await page.innerText('#busy'), /함께 지정할 수 없습니다/)
      assert.equal(created, 0)
    } else if (options === '?policy=auto') {
      assert.equal(data.policy, 'auto')
      assert.equal(await page.isVisible('#policy'), true)
      assert.equal(Number(data.workers), created)
      assert(created >= 2)
    }
    assert.deepEqual(errors, [])
    result.lab[options || 'default'] = { ...data, created }
    await page.close()
  }
  console.log(JSON.stringify(result, null, 2))
} finally {
  await browser?.close()
  server.closeAllConnections()
  server.close()
}
