import { build } from 'esbuild'
import { chromium } from 'playwright'
import { mkdirSync, writeFileSync } from 'node:fs'
const out = 'artifacts/semantic-spatial-interface/v3/web'
mkdirSync(out, { recursive: true })
const bundle = await build({
  entryPoints: ['scripts/v3-web-measure.tsx'],
  bundle: true,
  write: false,
  platform: 'browser',
  jsx: 'automatic',
  tsconfig: 'tsconfig.json',
  define: { 'process.env.NODE_ENV': '"production"' },
})
const full = process.argv.includes('--persistent')
const runs = []
for (let i = 0; i < (full ? 5 : 1); i++) {
  const browser = await chromium.launch({
    headless: true,
    channel: process.env.CHROME_CHANNEL || 'chrome',
  })
  try {
    const page = await browser.newPage({ viewport: { width: 1200, height: 480 } })
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    // Isolate the local fixture to get Chrome's high-resolution clock. Sub-tick durations
    // remain raw zeroes; report the observed precision with every sample batch.
    await page.route('http://localhost/measure', (route) =>
      route.fulfill({
        contentType: 'text/html',
        headers: {
          'Cross-Origin-Opener-Policy': 'same-origin',
          'Cross-Origin-Embedder-Policy': 'require-corp',
        },
        body: '<!doctype html><html lang="ko"><meta charset="utf-8"><body></body></html>',
      }),
    )
    await page.goto('http://localhost/measure')
    const clock = await page.evaluate(() => {
      let prev = performance.now(),
        step = Infinity
      for (let i = 0; i < 10000; i++) {
        const now = performance.now()
        if (now > prev) step = Math.min(step, now - prev)
        prev = now
      }
      return { isolated: crossOriginIsolated, tickMs: step }
    })
    await page.addScriptTag({ content: bundle.outputFiles[0].text })
    const run = await page.evaluate((full) => window.measure(full ? 10 : 2, full ? 100 : 8), full)
    if (errors.length) throw Error(errors.join('\n'))
    const p95 = full
      ? Object.fromEntries(
          Object.entries(run.samples).map(([id, s]) => [id, s.toSorted((a, b) => a - b)[94]]),
        )
      : undefined
    runs.push({ browser: browser.version(), clock, ...run, p95 })
    writeFileSync(out + (full ? '/persistent.json' : '/measure.json'), JSON.stringify(runs, null, 2))
    console.log({
      browser: browser.version(),
      clock,
      warmup: run.warmup,
      count: run.count,
      replacements: run.replacements,
      residual: run.residual,
      p95,
    })
  } finally {
    await browser.close()
  }
}
