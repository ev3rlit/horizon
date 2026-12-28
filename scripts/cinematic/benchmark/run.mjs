/** Fixed-profile local runner. Run one process, in the foreground, from the repository root. */
import { createHash, randomBytes } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { gzipSync } from 'node:zlib'
import { chromium } from 'playwright'
import { build } from 'esbuild'
import { PNG } from 'pngjs'
import { withGpuLock, within } from '../../../packages/rendering/tools/gpu-guard.ts'
import { budget, requests } from '../verify-measure.ts'

const root = import.meta.dirname
const pilot = process.argv.includes('--pilot')
const cutoff = process.argv.find((s) => s.startsWith('--until='))?.slice(8)
const deadline = cutoff ? Date.parse(cutoff) : Infinity
if (Number.isNaN(deadline)) throw Error('Bad deadline')
const selection = process.argv.find((s) => s.startsWith('--only='))?.slice(7)
if (selection && !pilot) throw Error('Only a rehearsal can select a subset')
const stamp = () => new Date().toISOString()
const digest = (b) => createHash('sha256').update(b).digest('hex')
const output = join(
  'artifacts',
  'cinematic-04',
  (pilot ? 'pilot-' : 'baseline-') + stamp().replace(/[:.]/g, '-'),
)
const save = (path, b) => writeFileSync(join(output, path), b, { flag: 'wx' })
const info = (path, data) => save(path, JSON.stringify(data, null, 2) + '\n')
const command = (name, ...args) => execFileSync(name, args, { encoding: 'utf8' }).trim()
const state = () => ({
  gpu: command('sysctl', '-n', 'machdep.cpu.brand_string'),
  os: 'macOS ' + command('sw_vers', '-productVersion') + ' ' + command('uname', '-m'),
  ac: command('pmset', '-g', 'batt').includes("'AC Power'"),
  node: process.versions.node,
  displays: JSON.parse(command('python3', join(root, 'display.py'))),
})
const tracing = new Set([
  'ProxyMain::BeginMainFrame',
  'PipelineReporter',
  'DrawFrame',
  'Display::FrameDisplayed',
  'SubmitCompositorFrameToPresentationCompositorFrame',
  'FramePresented',
])
async function trace(browser) {
  const client = await browser.newBrowserCDPSession()
  const events = []
  let fullness = 0
  client.on('Tracing.bufferUsage', ({ percentFull, value }) => {
    fullness = Math.max(fullness, percentFull ?? value ?? 0)
  })
  client.on('Tracing.dataCollected', ({ value }) => {
    for (const e of value) if (tracing.has(e.name) || e.name.startsWith('cin')) events.push(e)
  })
  const stop = new Promise((done) => client.once('Tracing.tracingComplete', done))
  await client.send('Tracing.start', {
    bufferUsageReportingInterval: 1000,
    traceConfig: {
      recordMode: 'recordAsMuchAsPossible',
      includedCategories: [
        'blink.user_timing',
        'benchmark',
        'disabled-by-default-devtools.timeline.frame',
        'disabled-by-default-display.framedisplayed',
      ],
      excludedCategories: ['*'],
      traceBufferSizeInKb: 262144,
    },
    transferMode: 'ReportEvents',
  })
  return async () => {
    await wait(200)
    await client.send('Tracing.end')
    const { dataLossOccurred } = await stop
    return { events, dataLossOccurred, fullness }
  }
}
async function server(bundle) {
  let host, active
  const token = () => randomBytes(24).toString('hex')
  const prefix = '/' + token() + '/'
  const app = createServer((req, res) => {
    if (req.headers.host !== host || !req.url.startsWith(prefix)) return res.writeHead(403).end()
    const route = req.url.slice(prefix.length)
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin')
    res.setHeader('Cross-Origin-Embedder-Policy', 'require-corp')
    if (req.method === 'GET' && route === '')
      return res
        .writeHead(200, { 'Content-Type': 'text/html' })
        .end(
          '<!doctype html><title>Everlight 04</title><link rel="icon" href="data:,"><style>body{margin:0;background:#222}canvas{display:block}</style><body><script type="module" src="work.js"></script>',
        )
    if (req.method === 'GET' && route === 'work.js')
      return res.writeHead(200, { 'Content-Type': 'text/javascript' }).end(bundle)
    if (
      req.method !== 'POST' ||
      req.headers.origin !== 'http://' + host ||
      !active ||
      route !== active.key ||
      String(active.bytes) !== req.headers['content-length']
    )
      return res.writeHead(400).end()
    const item = active
    active = undefined
    const b = Buffer.allocUnsafe(item.bytes)
    let at = 0
    req.on('data', (part) => {
      if (at + part.length > b.length) return req.destroy()
      part.copy(b, at)
      at += part.length
    })
    req.on('error', () => res.destroy())
    req.on('end', () => {
      if (at !== b.length) return res.writeHead(400).end()
      item.buffer = b
      res.writeHead(204).end()
    })
  })
  await new Promise((ok, fail) => app.once('error', fail).listen(0, '127.0.0.1', ok))
  host = '127.0.0.1:' + app.address().port
  return {
    origin: 'http://' + host + prefix,
    async transfer(bytes, fn) {
      if (active) throw Error('pending frame')
      const item = (active = { key: token(), bytes })
      try {
        await fn(item.key)
        if (!item.buffer) throw Error('output transfer')
        return item.buffer
      } finally {
        active = undefined
      }
    },
    async dispose() {
      app.closeAllConnections()
      await new Promise((ok) => app.close(ok))
    },
  }
}
function calibration(bytes, seq, pair) {
  const image = PNG.sync.read(bytes),
    { width, height, data } = image
  if (width < (pair ? 2088 : 1392) || height < 616) throw Error('clipped')
  const pixel = (x, y) => data[4 * (y * width + x)]
  let marker = 0
  for (let i = 0; i < 18; i++) if (pixel(i * 12 + 5, 608) > 127) marker |= 1 << i
  const region = (left, w, h) => {
    const rgb = Buffer.alloc(w * h * 3)
    let min = 255,
      max = 0,
      k = 0
    for (let y = 0; y < h; y++)
      for (let x = left; x < left + w; x++) {
        for (let c = 0; c < 3; c++) {
          const v = data[(y * width + x) * 4 + c]
          rgb[k++] = v
          min = Math.min(min, v)
          max = Math.max(max, v)
        }
      }
    return { min, max, digest: digest(rgb) }
  }
  return {
    seq,
    marker,
    expected: 0x10001 | ((seq + 2) << 1),
    main: region(0, 1392, 600),
    ...(pair && { guest: region(1392, 696, 300) }),
    png: digest(bytes),
  }
}
async function runOne(local, meta, signal) {
  const { api, path, run } = meta
  const before = state()
  const display = before.displays.find((d) => d.hz === 60 && d.width >= 2240 && d.height >= 940)
  if (!display || !before.ac) throw Error('60 Hz desktop and mains power required')
  const bounds = { left: display.x + 167, top: display.y + 190, width: 2240, height: 900 }
  const browser = await chromium.launch({
    channel: 'chrome',
    headless: false,
    chromiumSandbox: true,
    ignoreDefaultArgs: ['--enable-unsafe-swiftshader'],
    args: [
      '--enable-webgpu-developer-features',
      '--enable-precise-memory-info',
      '--window-position=' + bounds.left + ',' + bounds.top,
      '--window-size=2240,900',
    ],
  })
  const close = () => void browser.close().catch(() => {})
  signal.addEventListener('abort', close, { once: true })
  try {
    signal.throwIfAborted()
    const page = await browser.newPage({ viewport: null }),
      s = await browser.newBrowserCDPSession(),
      c = await page.context().newCDPSession(page)
    const {
      targetInfo: { targetId },
    } = await c.send('Target.getTargetInfo')
    const { windowId } = await s.send('Browser.getWindowForTarget', { targetId })
    await s.send('Browser.setWindowBounds', { windowId, bounds })
    await page.bringToFront()
    const errors = [],
      shots = []
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('console', (m) => {
      if (m.type() === 'error' && errors.length < 10) errors.push(m.text().slice(0, 400))
    })
    await page.exposeFunction('sendLook', () => page.keyboard.press('ArrowRight'))
    await page.exposeFunction('calibrate', async (seq) => {
      const b = await page.screenshot({
        type: 'png',
        clip: { x: 0, y: 0, width: path === 'pair' ? 2088 : 1392, height: 616 },
      })
      if (path !== 'seek' || [-1, 5, frames.length - 1].includes(seq)) save(run + '-' + seq + '.png', b)
      shots.push(calibration(b, seq, path === 'pair'))
    })
    const stop = path === 'capture' ? undefined : await trace(browser)
    const started = stamp()
    await page.goto(local.origin, { waitUntil: 'load' })
    const profile = {
      tabs: browser.contexts().flatMap((context) => context.pages()).length,
      browser: 'Chrome ' + browser.version(),
      display,
      bounds,
      before,
    }
    const frames = pilot
      ? requests(path).slice(0, path === 'seek' ? 7 : path === 'capture' ? 2 : 60)
      : requests(path)
    const data =
      path === 'capture'
        ? await (await import('./output.mjs')).produce(page, local, meta, frames, pilot)
        : JSON.parse(
            await page.evaluate(
              async (a) => JSON.stringify(await globalThis.play(...a)),
              [api, path, frames, pilot],
            ),
          )
    const events = stop ? await stop() : undefined
    const record = {
      meta,
      started,
      ended: stamp(),
      profile: { ...profile, after: state() },
      shots,
      errors,
      data,
      trace: events,
    }
    const raw = gzipSync(JSON.stringify(record), { level: 3 })
    save(run + '.json.gz', raw)
    const stats = {
      run,
      started,
      ended: record.ended,
      bytes: raw.length,
      sha256: digest(raw),
      renderer: data.renderer,
      events: events?.events.length,
      lost: events?.dataLossOccurred,
      errors,
      changes: data.changes,
      frames: data.rows.length,
      wallMs: data.wallMs,
      initial: data.initial,
      calibration: shots.map((t) => [
        t.seq,
        t.expected === t.marker,
        t.main.max - t.main.min,
        t.guest && t.guest.max - t.guest.min,
      ]),
    }
    console.log(JSON.stringify({ ...stats, calibration: stats.calibration.filter(([, ok]) => !ok) }))
    return stats
  } finally {
    signal.removeEventListener('abort', close)
    await browser.close()
  }
}
async function main() {
  mkdirSync(output, { recursive: true })
  console.log(output)
  const inputs = readFileSync('docs/features/cinematic-engine/evidence/03-integrated/inputs.sha256')
  const bundle = (
    await build({
      entryPoints: [join(root, 'work.ts')],
      bundle: true,
      format: 'esm',
      target: 'es2023',
      write: false,
    })
  ).outputFiles[0].contents
  const pinned = [
    'display.py',
    'instrument.ts',
    'work.ts',
    'play.entry.ts',
    'capture.entry.ts',
    'run.mjs',
    'output.mjs',
  ].map((file) => [file, digest(readFileSync(join(root, file)))])
  const locks = digest(readFileSync('package-lock.json'))
  const expected = budget.apis.map((api) => [
    api,
    digest(
      readFileSync('docs/features/cinematic-engine/evidence/03-integrated/' + api + '-retake.json'),
    ),
  ])
  const identities = { pinned, locks, bundle: digest(bundle), inputs: digest(inputs), expected }
  const buildId = digest(JSON.stringify({ pinned, locks, bundle: identities.bundle })),
    source = digest(JSON.stringify({ inputs: identities.inputs, expected }))
  info('identities.json', identities)
  const local = await server(bundle)
  try {
    info('profile.json', {
      started: stamp(),
      pilot,
      selection,
      build: buildId,
      source,
      bytes: bundle.length,
    })
    const results = []
    for (let rep = 1; rep <= (pilot ? 1 : budget.repeats); rep++)
      for (const api of budget.apis)
        for (const path of budget.paths) {
          if (
            selection &&
            !selection.split(',').includes(api + '-' + path) &&
            !selection.split(',').includes(path)
          )
            continue
          const run = [rep, api, path].join('-')
          const meta = {
            api,
            path,
            rep,
            run,
            build: buildId,
            source,
            seed: budget.seed,
            deviceGeneration: 1,
          }
          const budgetMs = Math.min(path === 'capture' ? 360000 : 240000, deadline - Date.now())
          if (budgetMs < (pilot ? 3000 : path === 'seek' ? 25000 : path === 'capture' ? 65000 : 125000))
            throw Error('Time limit before ' + run)
          const stop = new AbortController()
          console.log(stamp(), run)
          try {
            results.push(await within(run, budgetMs, () => runOne(local, meta, stop.signal)))
          } catch (error) {
            stop.abort()
            console.error(error)
            info(run + '-failed.json', { meta, stamp: stamp(), error: String(error) })
            if (!pilot && /exceeded|closed|lost/.test(String(error))) throw error
          }
        }
    info('runs.json', results)
  } finally {
    await local.dispose()
  }
}
for (let attempt = 0; ; attempt++) {
  try {
    await withGpuLock(main)
    break
  } catch (e) {
    if (!/GPU lock is held|headless browser is already/.test(e.message) || attempt >= 150) throw e
    if (!attempt) console.log('GPU occupied, waiting')
    await wait(2000)
  }
}
