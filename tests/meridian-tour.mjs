import assert from 'node:assert/strict'
import { copyFile, mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { preview } from 'vite'
import { chromium } from 'playwright'

// Unlike the frame-stepped recording, this drives the shipped document on
// the browser's own clock. No frame capture or Playwright polling in the loop.
const outDir = await mkdtemp(join(tmpdir(), 'meridian-realtime-'))
await copyFile(process.argv[2] ?? 'dist/meridian-offline.html', join(outDir, 'meridian.html'))
const server = await preview({
  configFile: false,
  build: { outDir },
  preview: { port: 5286, host: '127.0.0.1', strictPort: true },
})
const browser = await chromium.launch({ channel: 'chrome', chromiumSandbox: true })
try {
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } })
  const errors = []
  const requests = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text())
  })
  page.on('request', (r) => requests.push(r.url().slice(0, 100)))
  const url = 'http://127.0.0.1:5286/meridian.html?qa&clean'
  await page.goto(url)
  await page.waitForFunction(
    () => JSON.parse(document.querySelector('canvas').dataset.state || '{}').completedFaces >= 42,
  )
  const measurement = page.evaluate(async () => {
    const canvas = document.querySelector('canvas')
    const state = () => JSON.parse(canvas.dataset.state)
    const next = () => new Promise(requestAnimationFrame)
    const intervals = []
    const cpu = []
    const gpu = []
    const counts = new Array(8).fill(0)
    const levels = new Array(8).fill(0)
    const times = Array.from({ length: 8 }, () => [])
    const stamps = Array.from({ length: 8 }, () => [])
    let previousSample, previousFrame, previousTime, startFrame, startTime
    const begin = performance.now()
    for (;;) {
      const now = await next()
      if (now - begin > 47000) throw Error('Tour did not complete')
      const s = state()
      if (s.frames === previousFrame) throw Error('Renderer stopped advancing')
      if (s.tour && startTime === undefined) {
        startTime = now
        startFrame = s.frames
      }
      if (startTime === undefined) continue
      const delta = previousTime === undefined ? 0 : now - previousTime
      if (delta) intervals.push(delta)
      previousTime = now
      previousFrame = s.frames
      cpu.push(window.meridianCpu.at(-1))
      const sample = window.meridianSamples?.at(-1)
      const fresh = sample && sample !== previousSample
      if (fresh) gpu.push(sample.at(-1))
      previousSample = sample
      if (!s.tour) break
      // Classify the actual poses, independent of the tour's time counter.
      const id =
        s.z < -400
          ? 7
          : s.z < -200
            ? 6
            : s.h === 22
              ? 5
              : s.z > 200
                ? 4
                : s.z > 38
                  ? 3
                  : s.z > 34
                    ? 2
                    : s.z > 15
                      ? 1
                      : 0
      counts[id]++
      if (delta) times[id].push(delta)
      if (fresh) stamps[id].push(sample.at(-1))
      levels[id] = Math.max(levels[id], s.rms)
    }
    const stats = (samples) => {
      if (!samples.length) return null
      samples.sort((a, b) => a - b)
      const quantile = (p) => +samples[Math.ceil(samples.length * p) - 1].toFixed(3)
      return {
        n: samples.length,
        p50: quantile(0.5),
        p95: quantile(0.95),
        p99: quantile(0.99),
        max: quantile(1),
      }
    }
    const end = state()
    return {
      adapter: end.adapter,
      pixels: [canvas.width, canvas.height],
      duration: (previousTime - startTime) / 1000,
      submittedFrames: previousFrame - startFrame,
      intervalMs: stats(intervals),
      over25ms: intervals.filter((n) => n > 25).length,
      cpuMs: stats(cpu),
      gpuMs: stats(gpu),
      counts,
      slowByShot: times.map((values) => values.filter((n) => n > 25).length),
      gpuByShot: stamps.map((values) => {
        const s = stats(values)
        return s && [s.p50, s.p95]
      }),
      levels,
      final: [end.x, end.h, end.z, end.yaw, end.pitch],
      audio: end.audio,
    }
  })
  await page.keyboard.press('c')
  const result = await measurement
  console.log(JSON.stringify(result, null, 2))
  assert.deepEqual(result.pixels, [1920, 1080])
  assert(Math.abs(result.duration - 40) < 0.5)
  assert.equal(result.intervalMs.n, result.submittedFrames)
  assert(result.counts.every((n) => n > 0))
  assert(result.levels.every((n) => n > 0))
  assert.deepEqual(result.final, [310, 0, -480, -1.98, 0.361])
  assert.equal(result.audio, 'running')
  await page.keyboard.down('w')
  await page.waitForFunction(() => JSON.parse(document.querySelector('canvas').dataset.state).x < 309)
  await page.keyboard.up('w')
  assert.deepEqual(errors, [])
  assert.deepEqual(requests, [url])
  console.log('Live tour passed. Walking resumed at the final pose.')
} finally {
  await browser.close()
  await server.close()
}
