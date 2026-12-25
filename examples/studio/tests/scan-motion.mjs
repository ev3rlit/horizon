import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { build } from 'vite'
import { browserTest } from './browser.mjs'
import { PNG } from 'pngjs'

const out = 'artifacts/matterhorn/pass/motion'
const quick = process.argv.includes('--quick')
await mkdir(out, { recursive: true })
await build({
  logLevel: 'error',
  build: {
    outDir: out + '/preview',
    rolldownOptions: {
      input: 'examples/studio/tests/scan-motion-entry.mjs',
      output: { entryFileNames: '[name].js' },
    },
  },
})
const runs = []
const pixels = []
const shots = new Map()
const median = (values) => quantile(values, 0.5)
function quantile(values, p) {
  const a = values.slice().sort((x, y) => x - y)
  return a[Math.ceil(p * a.length) - 1]
}
function report(samples) {
  const events = []
  for (let i = 0; i < 2; i++) {
    let last = samples[0].scans[i].target
    for (let n = 1; n < samples.length; n++) {
      const { target } = samples[n].scans[i]
      if (target === last) continue
      const find = (fn) => samples.slice(n).find((row) => fn(row.scans[i])).t - samples[n].t
      const ready = find((s) => s.ready)
      const done = find((s) => s.tier === target)
      const displayed =
        samples.slice(n).find((row) => row.scans[i].tier === target).completed - samples[n].t
      assert.ok(Number.isFinite(displayed))
      const prefetched = samples
        .slice(0, n)
        .reverse()
        .find((row) => row.scans[i].prefetch === target || row.scans[i].blending === target)
      const transition = samples.filter(
        (row) =>
          row.scans[i].blending === target &&
          row.t <= samples[n].t + done &&
          row.t >= samples[n].t - 500,
      )
      events.push({
        i,
        from: last,
        target,
        t: samples[n].t,
        ready,
        done,
        displayed,
        prefetched: target !== 'far' && !!prefetched && samples[n].t - prefetched.t < 500,
        weights: transition.map((row) => row.scans[i].weight),
      })
      last = target
    }
  }
  const dt = samples.slice(1).map((row, i) => row.t - samples[i].t)
  const duration = samples.at(-1).t - samples[0].t
  return {
    events,
    fps: (dt.length * 1000) / duration,
    p95: quantile(dt, 0.95),
    max: Math.max(...dt),
    cpu: median(samples.map((s) => s.cpu)),
    avg: dt.reduce((s, d, i) => s + d * samples[i].mib, 0) / duration,
    peak: Math.max(...samples.map((s) => s.mib)),
  }
}
await browserTest(async (browser, url) => {
  for (const mode of quick ? ['auto', 'predictive'] : ['auto', 'predictive', 'predictive', 'auto']) {
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 })
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('console', (m) => {
      if (m.type() === 'error' || /GPUValidationError|Invalid ShaderModule|TSL:/.test(m.text())) {
        if (!errors.length) console.error(m.text().slice(0, 500))
        errors.push(m.text().slice(0, 200))
      }
    })
    await page.goto(url + '/examples/studio/tests/bench.html')
    await page.addScriptTag({ type: 'module', url: url + '/' + out + '/preview/scan-motion-entry.js' })
    const device = await page.evaluate((mode) => window.startStudy(mode), mode)
    assert.equal(device.api, 'WebGPU')
    assert.equal(device.software, false)
    console.log(browser.version(), mode, device.api)
    for (const speed of quick ? [4] : [2, 6]) {
      const samples = await page.evaluate((speed) => window.runRoute(speed), speed)
      const stats = report(samples)
      console.log(mode, speed, JSON.stringify(stats))
      assert.equal(stats.events.length, 8)
      assert.ok(samples.at(-1).scans.every((s) => s.tier === 'far' && !s.pending))
      assert.ok(Math.abs(samples[0].mib - samples.at(-1).mib) < 0.01)
      if (mode === 'predictive') {
        assert.ok(stats.events.some((e) => e.prefetched))
        assert.ok(stats.events.some((e) => e.weights.some((w) => w > 0 && w < 1)))
      }
      await writeFile(out + '/route-' + runs.length + '.json', JSON.stringify(samples))
      runs.push({ mode, speed, ...stats })
    }
    const jump = await page.evaluate(async () => {
      const { draw, settle, gpu } = window.study
      await settle(200)
      const t = performance.now()
      let ready,
        done,
        frames = 0
      while (!done && performance.now() - t < 5000) {
        const { scans } = draw(0.3)
        await gpu.submitted()
        if (!ready && scans.every((s) => s.ready)) ready = performance.now() - t
        if (scans.every((s) => s.tier === 'original')) done = performance.now() - t
        if (scans.some((s) => s.weight > 0 && s.weight < 1)) frames++
        await new Promise(requestAnimationFrame)
      }
      return { ready, done, frames }
    })
    assert.ok(jump.done && (mode === 'auto' || jump.frames > 0))
    console.log('jump', jump)
    runs.at(-1).jump = jump
    if (!shots.has(mode)) {
      shots.set(mode, [])
      for (const d of [0.3, 10, 50]) {
        const data = await page.evaluate(async (d) => {
          const { settle, draw, canvas } = window.study
          await settle(d)
          draw(d)
          return canvas.toDataURL().split(',')[1]
        }, d)
        const bytes = Buffer.from(data, 'base64')
        await writeFile(out + '/' + mode + '-' + d + '.png', bytes)
        const image = PNG.sync.read(bytes)
        shots.get(mode).push(image)
      }
    }
    await page.evaluate(() => window.study.engine.dispose())
    await page.close()
    assert.deepEqual(errors.slice(0, 3), [])
    await writeFile(
      out + '/runs.json',
      JSON.stringify({ browser: browser.version(), runs }, null, 2) + '\n',
    )
  }
})
for (const [i, image] of shots.get('auto').entries()) {
  const other = shots.get('predictive')[i]
  let sum = 0
  for (let j = 0; j < image.data.length; j++) sum += Math.abs(image.data[j] - other.data[j])
  const delta = sum / (image.width * image.height * 3)
  pixels.push({ distance: [0.3, 10, 50][i], meanAbsoluteRGB: delta })
  console.log('RGB difference', i, delta)
  assert.ok(delta < 0.5)
}
const summary = { ...JSON.parse(await readFile(out + '/runs.json', 'utf8')), pixels }
await writeFile(out + '/results.json', JSON.stringify(summary, null, 2) + '\n')
