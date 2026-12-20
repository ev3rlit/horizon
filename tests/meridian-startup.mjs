import assert from 'node:assert/strict'
import { copyFile, mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { preview } from 'vite'

// Separate pipeline / buffer warmup from audio activation. The first trial
// begins as soon as the seventh reflection capture has been submitted, the
// second after 1.5 seconds of idle frames. Measure in the page's clock.
const outDir = await mkdtemp(join(tmpdir(), 'meridian-startup-'))
await copyFile(process.argv[2] ?? 'dist/meridian-offline.html', join(outDir, 'meridian.html'))
const server = await preview({
  configFile: false,
  build: { outDir },
  preview: { port: 5288, host: '127.0.0.1', strictPort: true },
})
const b = await chromium.launch({ channel: 'chrome', chromiumSandbox: true })
try {
  for (const delay of [0, 1500]) {
    const p = await b.newPage({ viewport: { width: 1920, height: 1080 } })
    const errors = []
    p.on('pageerror', (e) => errors.push(e.message))
    p.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text())
    })
    await p.addInitScript(() => {
      const data = { key: 0, ready: 0, first: 0, gaps: [], tasks: [], contextMs: 0, handlerMs: 0 }
      window.bootData = data
      const DefaultContext = window.AudioContext
      window.AudioContext = class extends DefaultContext {
        constructor(...opts) {
          const before = performance.now()
          super(...opts)
          data.contextMs = Math.round(performance.now() - before)
          data.contextAt = Math.round(before)
        }
      }
      const observer = new PerformanceObserver((entries) => {
        for (const e of entries.getEntries())
          data.tasks.push([Math.round(e.startTime), Math.round(e.duration)])
      })
      observer.observe({ type: 'longtask' })
      addEventListener(
        'keydown',
        () => {
          data.key = performance.now()
          setTimeout(() => {
            data.handlerMs = Math.round(performance.now() - data.key)
          }, 0)
        },
        true,
      )
      let prev
      function tick(now) {
        const s = JSON.parse(document.querySelector('canvas')?.dataset.state ?? '{}')
        if (s.frames) {
          data.first ||= now
          if (s.completedFaces >= 42) data.ready ||= now
          if (!data.key) data.audibleBeforeKey ||= s.rms > 0
          else data.audibleAfterKey ||= s.rms > 0
          if (now - prev > 25)
            data.gaps.push([
              s.frames,
              Math.round(prev),
              Math.round(now - prev),
              Math.round(performance.now() - now),
              Math.round(window.meridianCpu.at(-1)),
            ])
          prev = now
        }
        requestAnimationFrame(tick)
      }
      requestAnimationFrame(tick)
    })
    await p.goto('http://127.0.0.1:5288/meridian.html?qa&clean')
    await p.waitForFunction(() => window.bootData.ready > 0)
    if (delay) await p.waitForTimeout(delay)
    await p.keyboard.press('c')
    await p.waitForTimeout(2050)
    const result = await p.evaluate(() => window.bootData)
    console.log(JSON.stringify({ delay, ...result }))
    assert(result.key > 0 && result.ready >= result.first)
    assert(!result.audibleBeforeKey && result.audibleAfterKey)
    assert.deepEqual(errors, [])
    await p.close()
  }
} finally {
  await b.close()
  await server.close()
}
