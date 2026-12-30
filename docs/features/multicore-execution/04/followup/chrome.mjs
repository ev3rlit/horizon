import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { existsSync } from 'node:fs'
import { baseline, calibration, plan, clockResult, quantile, get } from './study.mjs'
import { fileBytes, stamp, reserve, save, metadata } from './environment.mjs'

export async function pageForMeter(action) {
  const { chromium } = await import('playwright')
  const main = fileBytes('meter-web')
  const server = createServer((req, res) => {
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin')
    res.setHeader('Cross-Origin-Embedder-Policy', 'require-corp')
    if (req.url === '/') {
      res.setHeader('content-type', 'text/html')
      return res.end(
        '<!doctype html><meta charset=utf-8><title>04</title><link rel="icon" href="data:,"><body>',
      )
    }
    if (req.url === '/main.mjs') {
      res.setHeader('content-type', 'text/javascript')
      return res.end(main)
    }
    res.writeHead(404)
    res.end()
  })
  let chrome
  const errors = []
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  try {
    const local = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
    chrome = await chromium.launch({
      executablePath: process.env.CHROMIUM_PATH ?? (existsSync(local) ? local : undefined),
      chromiumSandbox: true,
    })
    assert.equal(chrome.version(), baseline.machine.chrome)
    const page = await chrome.newPage({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 })
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('worker', () => errors.push('unexpected meter worker'))
    await page.goto('http://127.0.0.1:' + server.address().port)
    await action(page, chrome.version(), () => assert.deepEqual(errors, []))
    assert.deepEqual(errors, [])
  } finally {
    await chrome?.close()
    server.closeAllConnections()
    server.close()
  }
}
// Two fixed spans. No setup, warmups or product calls during the preflight.
export async function sampleClock(page) {
  return page.evaluate(async (n) => {
    const entry = await import('/main.mjs')
    if (typeof entry.setup !== 'function') throw Error('missing setup')
    const consecutive = new Float64Array(n),
      empty = new Float64Array(n)
    let previous = performance.now()
    for (let i = 0; i < n; i++) {
      const t = performance.now()
      consecutive[i] = t - previous
      previous = t
    }
    for (let i = 0; i < n; i++) {
      const begin = performance.now()
      const end = performance.now()
      empty[i] = end - begin
    }
    const us = (ms) => Math.round(ms * 1e6) / 1e3
    return {
      isolated: crossOriginIsolated,
      secure: isSecureContext,
      cores: navigator.hardwareConcurrency,
      consecutive: Array.from(consecutive, us),
      empty: Array.from(empty, us),
    }
  }, plan.clockCount)
}
if (import.meta.main) {
  const unlock = reserve('P0-clock')
  try {
    let receipt = get(calibration)
    if (!receipt) {
      const meta = metadata('meter-web', ['chrome.mjs'])
      await pageForMeter(async (page, version, check) => {
        meta.chrome = version
        const raw = await sampleClock(page)
        const stopped = stamp()
        check()
        assert.equal(stopped.power, meta.power)
        assert(raw.secure && raw.isolated && raw.cores === meta.cores)
        receipt = { meta, ...raw, stopped, complete: true }
        save(calibration, receipt)
      })
    }
    console.log(
      'P0 Chrome',
      receipt.meta.chrome,
      'step (us)',
      Math.min(...receipt.consecutive.filter((t) => t > 0)),
      'empty p95 (us)',
      quantile(receipt.empty, 0.95),
      'proceed',
      clockResult(receipt),
    )
  } finally {
    unlock()
  }
}
