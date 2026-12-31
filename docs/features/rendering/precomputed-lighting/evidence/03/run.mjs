// node --import tsx docs/features/rendering/precomputed-lighting/evidence/03/run.mjs --root /tmp/build/scan --host standalone --api webgpu --observation tower-fhd --policy B --run 1 --frames 12 --out /tmp/lighting
import assert from 'node:assert/strict'
import { parseArgs } from 'node:util'
import { createHash } from 'node:crypto'
import { readFileSync, existsSync, mkdirSync, writeFileSync, readdirSync } from 'node:fs'
import { cpus, release, totalmem } from 'node:os'
import { join, resolve } from 'node:path'
import { gzipSync } from 'node:zlib'
import { chromium } from 'playwright'
import { preview } from 'vite'
import { within } from '../../../../../../packages/rendering/tools/gpu-guard.ts'
import { whenAvailable } from '../../../../../../packages/rendering/tools/offline/trace-lock.mjs'
import * as metrics from '../../../../../../packages/rendering/src/lighting/metrics.ts'

const string = { type: 'string' }
const { values: o } = parseArgs({
  options: {
    host: string,
    api: string,
    observation: string,
    policy: string,
    run: { ...string, default: '1' },
    frames: { ...string, default: '720' },
    out: { ...string, default: 'artifacts/hybrid-lighting' },
    root: string,
    ui: { type: 'boolean' },
    layers: { type: 'boolean' },
    headed: { type: 'boolean' },
    pixel: { type: 'boolean' },
    port: { ...string, default: '5194' },
  },
})
const { host, api, observation, policy } = o
const root = resolve(o.root ?? (host === 'editor' ? 'packages/editor/dist' : 'artifacts/spatial-scan'))
const frames = Number(o.frames),
  run = Number(o.run)
const matrix = JSON.parse(
  readFileSync(new URL('../../fixtures/02/observations.json', import.meta.url), 'utf8'),
)
const view = matrix.views.find((v) => v.id === observation)
assert(view, 'Unknown observation')
assert(['editor', 'standalone'].includes(host))
assert(['webgl2', 'webgpu'].includes(api))
assert(['A', 'B'].includes(policy))
assert(!o.ui || !o.layers, 'Select either UI or linear capture')
assert(!o.pixel || o.ui, 'Pixel evidence requires --ui')
assert(Number.isInteger(frames) && frames >= 1 && frames <= matrix.frames)
assert(Number.isSafeInteger(run) && run > 0)
assert(
  existsSync(join(root, 'index.html')),
  'Build the selected product host first, then pass --root <its output directory>',
)
const files = readdirSync(root, { recursive: true })
  .filter((f) => /\.(?:html|js|css|wasm)$/.test(f))
  .sort()
const build = createHash('sha256')
for (const file of files)
  build
    .update(file)
    .update('\0')
    .update(readFileSync(join(root, file)))
const report = {
  schema: 'lighting.measurement.1',
  at: new Date().toISOString(),
  host,
  api,
  observation,
  policy,
  run,
  frames,
  mode: o.ui ? 'ui' : o.layers ? 'layers' : frames < 720 ? 'smoke' : 'throughput',
  build: build.digest('hex'),
  system: { os: release(), memory: totalmem(), cpu: cpus()[0]?.model, headed: !!o.headed },
  warnings: [],
  errors: [],
}
const stem = [host, api, observation, policy, run, o.ui || o.layers ? report.mode : frames].join('-')
const dir = resolve(o.out)
mkdirSync(dir, { recursive: true })
const path = join(dir, stem + '.json.gz')
assert(!existsSync(path), 'Refusing to overwrite an earlier run. Use a new --run or --out.')
const [width, height] = view.size
const renderer = policy === 'B' ? 'hybrid' : 'direct'
const params = new URLSearchParams({
  sample: 'spatial-scan',
  quality: 'path',
  renderer,
  api,
  view: String(view.shot + 1),
  detail: view.detail ? '1' : '0',
  observation,
  ...(o.layers ? { layers: '1' } : !o.ui && { measure: '1', frames: String(frames) }),
})

async function captureLayers(page) {
  const handle = await page.waitForFunction(
    () => {
      const fail = document.querySelector('output[data-status=error],.spatial-scan [role=alert]')
      if (fail) throw Error(fail.innerText)
      const c = document.querySelector('canvas[data-lighting]')
      const data = window.__lightingLayers
      if (!data || !c?.dataset.rendered) return
      const { frame, count, startupMs, elapsedMs, completedMs, stats } = data
      return {
        frame,
        count,
        startupMs,
        elapsedMs,
        completedMs,
        stats,
        policy: c.dataset.policy,
        api: c.dataset.api,
        size: [c.width, c.height],
      }
    },
    undefined,
    { timeout: 60000 },
  )
  const capture = (report.capture = await handle.jsonValue())
  assert.deepEqual(capture.frame, {
    size: view.size,
    sourceKey: view.source[0],
    viewKey: view.stillView[0],
    time: 7.68,
  })
  assert.deepEqual([capture.api, capture.policy, capture.size], [api, renderer, view.size])
  assert.equal(capture.stats.policy, renderer)
  assert(!capture.stats.preparing && capture.startupMs >= 0)
  assert(!capture.stats.unsupported, capture.stats.unsupported)
  assert(capture.count > 0 && capture.completedMs > 0 && capture.completedMs <= capture.elapsedMs)
  const files = {}
  let surface
  for (const key of ['surface', 'confidence', 'emission', 'direct', 'indirect', 'total']) {
    const data = Buffer.allocUnsafe(
      width * height * (key === 'surface' ? 1 : key === 'confidence' ? 4 : 12),
    )
    for (let start = 0; start < data.length;) {
      const end = Math.min(start + 1024 * 1024, data.length)
      const encoded = await page.evaluate(
        ({ key, start, end, length }) => {
          const raw = window.__lightingLayers.raw[key]
          if (
            !(raw instanceof (key === 'surface' ? Uint8Array : Float32Array)) ||
            raw.byteLength !== length
          )
            throw Error('Unexpected linear field format ' + key)
          const span = new Uint8Array(raw.buffer, raw.byteOffset + start, end - start)
          if (span.toBase64) return span.toBase64()
          let body = ''
          for (let i = 0; i < span.length; i += 16384)
            body += String.fromCharCode(...span.subarray(i, i + 16384))
          return btoa(body)
        },
        { key, start, end, length: data.length },
      )
      assert.equal(data.write(encoded, start, 'base64'), end - start)
      start = end
    }
    if (key === 'surface') {
      surface = data
      assert(
        surface.every((x) => x === 0 || x === 1),
        'Invalid surface mask',
      )
    } else {
      const values = new Float32Array(data.buffer, data.byteOffset, data.length / 4)
      assert(
        values.every((v) => Number.isFinite(v) && v >= 0),
        'Invalid linear layer ' + key,
      )
      if (key === 'confidence') {
        let nonzero = 0,
          peak = 0
        let visible = 0,
          covered = 0
        for (let i = 0; i < values.length; i++) {
          assert(values[i] <= 1)
          if (surface[i] && values[i] > 0) {
            nonzero++
            peak = Math.max(peak, values[i])
          }
          visible += surface[i]
          if (surface[i] && values[i] >= 0.8) covered++
        }
        capture.provisionalCoverage = {
          visible,
          covered,
          ratio: visible ? covered / visible : null,
          nonzero,
          peak,
          independentMask: false,
        }
      }
    }
    if (key === 'indirect') {
      const rgb = new Float32Array(data.buffer, data.byteOffset, data.length / 4)
      let peak = 0,
        nonzero = 0
      for (let i = 0; i < rgb.length; i += 3) {
        const m = Math.max(rgb[i], rgb[i + 1], rgb[i + 2])
        if (m > 0) nonzero++
        peak = Math.max(peak, m)
      }
      capture.indirect = { nonzero, peak }
    }
    const name = stem + '-' + key + (key === 'surface' ? '.u8' : '.f32')
    writeFileSync(join(dir, name), data, { flag: 'wx' })
    files[key] = { name, sha256: createHash('sha256').update(data).digest('hex') }
  }
  assert.deepEqual(report.errors, [])
  const file = join(dir, stem + '.json')
  writeFileSync(
    file,
    JSON.stringify(
      {
        schema: 'lighting.layers.1',
        frame: capture.frame,
        api,
        policy,
        build: report.build,
        files,
        startupMs: capture.startupMs,
        completedMs: capture.completedMs,
        direct: 'total - emission - indirect, residual',
        independentClosure: false,
      },
      null,
      2,
    ) + '\n',
    { flag: 'wx' },
  )
  console.log(file, capture.count, capture.completedMs, capture.provisionalCoverage)
}

async function record(page) {
  const handle = await page.waitForFunction(
    () => {
      const result = window.__lightingRun
      if (result && result.status !== 'running') return result
      const fail = document.querySelector('output[data-status=error],.spatial-scan [role=alert]')
      if (fail) throw Error(fail.innerText)
    },
    undefined,
    { timeout: 80000 },
  )
  const data = (report.data = await handle.jsonValue())
  assert.equal(data.status, 'done', data.error)
  assert.deepEqual(
    [data.observation, data.api, data.frames, data.size],
    [observation, api, frames, view.size],
  )
  assert.equal(data.rows.length, 4 * frames)
  report.policyTransition = metrics.validatePolicy(data.rows, renderer)
  report.summaries = metrics.measure(data, matrix.segments)
  // Fingerprint the actual trajectory. Smoke runs compare the same prefix from a fresh CPU playback.
  const obs =
    frames === matrix.frames
      ? undefined
      : await import('../../../../../../examples/rendering/spatial-scan/hybrid-observations.ts')
  const play = obs?.playback(obs.view(observation))
  report.tracks = matrix.segments.map((segment, part) => {
    const hash = createHash('sha256')
    for (const row of data.rows.slice(part * frames, (part + 1) * frames)) {
      assert.equal(row.sourceKey, view.source[segment === 'edit' ? 1 : 0])
      if (play) assert.equal(row.viewKey, play(segment, row.id).viewKey)
      hash.update(JSON.stringify([row.id, row.time, row.sourceKey, row.viewKey]) + '\n')
    }
    const digest = hash.digest('hex')
    if (!play) assert.equal(digest, view.motion[segment === 'edit' ? 1 : 0])
    return digest
  })
  report.display = 'unknown — device completion notifications only'
  report.canvas = await page
    .locator('canvas[data-lighting]')
    .first()
    .evaluate((c) => ({
      active: [c.width, c.height],
      css: [c.clientWidth, c.clientHeight],
      policy: c.dataset.policy,
      api: c.dataset.api,
    }))
  assert.deepEqual(report.canvas.active, view.size)
  assert.equal(report.canvas.api, api)
  assert.equal(report.canvas.policy, renderer)
}

async function interact(page) {
  report.steps = []
  const obs = await import('../../../../../../examples/rendering/spatial-scan/hybrid-observations.ts')
  const play = obs.playback(obs.view(observation))
  const movedKey = play('cold', 120).viewKey
  const editedKey = play('edit', 120).viewKey
  let prev
  const action = (name) => page.locator('button[data-action="' + name + '"]').click({ timeout: 5000 })
  const inspect = async (step, policy, changed = false) => {
    const then = performance.now()
    if (step === 'open' || step === 'reopen') await page.goto(report.url)
    else await action(step === 'initial-hybrid' ? 'hybrid' : step)
    const result = await page.waitForFunction(
      ({ policy, prior }) => {
        const output = document.querySelector('output[data-status]')
        if (['error', 'unsupported'].includes(output?.dataset.status)) throw Error(output.innerText)
        const c = document.querySelector('canvas[data-lighting]')
        if (
          !c ||
          !c.dataset.rendered ||
          c.dataset.rendered === prior ||
          c.dataset.policy !== policy ||
          output?.dataset.status !== 'ready'
        )
          return
        return {
          size: [c.width, c.height],
          css: [c.clientWidth, c.clientHeight],
          viewKey: c.dataset.rendered,
          api: c.dataset.api,
          policy: c.dataset.policy,
          firstPolicy: c.dataset.firstPolicy,
          firstFrame: c.dataset.firstFrame,
          label: output.innerText,
        }
      },
      { policy, prior: changed ? prev : null },
      { timeout: 20000 },
    )
    const row = await result.jsonValue()
    prev = row.viewKey
    assert.deepEqual(row.size, view.size)
    assert.equal(row.api, api)
    assert.equal(row.firstPolicy, 'direct', 'Cold display must not wait on the hybrid producer')
    assert.equal(row.firstFrame, view.stillView[0])
    const expected =
      step === 'open' || step === 'reopen' ? view.stillView[0] : step === 'edit' ? editedKey : movedKey
    assert.equal(row.viewKey, expected, 'UI changed a different camera or light than requested')
    const readyMs = performance.now() - then
    const png = await page.locator('canvas[data-lighting]').first().screenshot({ timeout: 5000 })
    writeFileSync(join(dir, stem + '-' + step + '.png'), png, { flag: 'wx' })
    report.steps.push({ step, ...row, readyMs, image: createHash('sha256').update(png).digest('hex') })
  }
  await inspect('open', renderer)
  await inspect('move', renderer, true)
  const moved = prev
  await inspect('edit', renderer, true)
  await inspect('undo', renderer, true)
  assert.equal(prev, moved, 'Undo must restore the same camera and inputs')
  if (renderer === 'direct') await inspect('initial-hybrid', 'hybrid')
  await inspect('direct', 'direct')
  await inspect('hybrid', 'hybrid')
  if (o.pixel) {
    await page.locator('canvas[data-lighting]').first().click({ timeout: 5000 })
    const read = await page.waitForFunction(
      () => {
        const t = document.querySelector('[data-pixel]')?.textContent
        if (t?.startsWith('{')) return JSON.parse(t)
        if (t && !t.includes('읽는 중')) throw Error(t)
      },
      undefined,
      { timeout: 20000 },
    )
    const pixel = await read.jsonValue()
    assert.equal(pixel.data.viewKey, moved)
    assert.equal(pixel.data.policy, 'hybrid')
    assert(pixel.data.roles.includes('lighting.layers'))
    assert(pixel.data.confidence >= 0 && pixel.data.confidence <= 1)
    for (const key of ['emission', 'direct', 'indirect', 'total']) {
      const rgb = pixel.data.linear[key]
      assert.equal(rgb.length, 3)
      assert(rgb.every((v) => Number.isFinite(v) && v >= 0))
    }
    if (pixel.data.row >= 0) assert.equal(pixel.data.dominant.value.row, pixel.data.row)
    report.pixel = pixel
  }
  await action('close')
  await page
    .locator('.print-view:not([data-hybrid-view])')
    .first()
    .waitFor({ state: 'visible', timeout: 8000 })
  report.steps.push({ step: 'close' })
  await inspect('reopen', renderer)
  await action('live')
  await page
    .locator('.spatial-scan:not(.print-view) canvas:not([data-lighting])')
    .first()
    .waitFor({ state: 'visible', timeout: 8000 })
  report.steps.push({ step: 'live' })
}
await whenAvailable(async () => {
  let browser, server
  try {
    await within(stem, 90000, async () => {
      server = await preview({
        configFile: false,
        root,
        build: { outDir: root },
        preview: {
          host: '127.0.0.1',
          port: Number(o.port),
          strictPort: true,
          headers: {
            'Cross-Origin-Opener-Policy': 'same-origin',
            'Cross-Origin-Embedder-Policy': 'require-corp',
          },
        },
      })
      report.url = server.resolvedUrls.local[0] + '?' + params
      browser = await chromium.launch({
        channel: 'chrome',
        headless: !o.headed,
        chromiumSandbox: true,
        ignoreDefaultArgs: ['--enable-unsafe-swiftshader'],
        timeout: 15000,
      })
      const { gpu } = await (await browser.newBrowserCDPSession()).send('SystemInfo.getInfo')
      report.adapter = gpu.auxAttributes.glRenderer
      report.chrome = browser.version()
      assert(
        report.adapter && !/swiftshader|llvmpipe|software/i.test(report.adapter),
        'No verified hardware adapter',
      )
      const page = await browser.newPage({
        viewport: { width: width + 380, height: height + 96 },
        deviceScaleFactor: 1,
      })
      page.on('pageerror', (e) => report.errors.push(e.message))
      page.on('console', (m) => {
        if (m.type() === 'error' && report.errors.length < 6 && !m.text().includes('favicon.ico'))
          report.errors.push(m.text().slice(0, 1600))
        if (m.type() === 'warning' && report.warnings.length < 5)
          report.warnings.push(m.text().slice(0, 800))
      })
      if (o.ui) await interact(page)
      else {
        await page.goto(report.url)
        if (o.layers) await captureLayers(page)
        else await record(page)
      }
      assert.deepEqual(report.errors, [])
    })
  } catch (error) {
    report.errors.push(String(error))
    throw error
  } finally {
    await browser?.close()
    if (server) await server.close()
    writeFileSync(path, gzipSync(JSON.stringify(report)), { flag: 'wx' })
    console.log(
      path,
      report.adapter,
      report.mode,
      report.errors.slice(0, 2),
      report.summaries?.segments.map((s) => [
        s.segment,
        s.completed.fps,
        s.completed.p95,
        s.throughput,
        s.display,
      ]) ?? report.steps?.map((s) => s.step),
    )
  }
})
