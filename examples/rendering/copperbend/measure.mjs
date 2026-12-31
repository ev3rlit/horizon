/** Node 24 + tsx. Run one declared configuration serially on one device. */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createServer } from 'node:http'
import { execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { readFile, writeFile, mkdir, appendFile } from 'node:fs/promises'
import { arch, cpus, release, totalmem, platform } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { onDevice } from './browser.mjs'
import { bundle, output } from './build.mjs'
import { replay, summarise } from './capture.mjs'

const label = process.argv[2] ?? 'calibrate'
const calibration = label === 'calibrate'
// Fresh checkouts reproduce the reference gather using the same shaders and selection.
const transfer = label === '04A' ? 'full' : 'pages'
if (!['calibrate', '04A', '04B1', '04B2', 'meadow'].includes(label))
  throw Error('Use calibrate, 04A, 04B1, 04B2 or meadow')
const path = label === 'meadow' ? 8 : calibration ? Number(process.argv[3] ?? 3) : 3
assert.ok([3, 8].includes(path))
const rounds = calibration ? 1 : 3
const setup = calibration ? { intervals: 80, warmup: 20, path } : { intervals: 600, warmup: 120, path }
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex')
const base = join(output, 'measurements'),
  dir = join(base, calibration && path === 8 ? 'calibrate-meadow' : label)
const file = (name, data) => writeFile(join(dir, name), JSON.stringify(data, null, 2) + '\n')
const record = async (kind, data) =>
  appendFile(
    join(base, 'runs.jsonl'),
    JSON.stringify({ at: new Date().toISOString(), label, kind, ...data }) + '\n',
  )
const environment = () => {
  const source = {
    platform: platform(),
    architecture: arch(),
    version: release(),
    cpu: cpus()[0].model,
    memory: totalmem(),
  }
  if (platform() === 'darwin') {
    const displays = JSON.parse(
      execFileSync('system_profiler', ['SPDisplaysDataType', '-json'], { encoding: 'utf8' }),
    )
    source.video = displays.SPDisplaysDataType.map((card) => ({
      name: card.sppci_model,
      displays: (card.spdisplays_ndrvs ?? []).map((d) => ({
        resolution: d._spdisplays_resolution,
        mode: d._spdisplays_pixels,
        refresh: d.spdisplays_refresh_rate,
      })),
    }))
    source.power = execFileSync('pmset', ['-g', 'batt'], { encoding: 'utf8' }).split('\n')[0]
  }
  return source
}
function inspect(data, api, h) {
  const { frames } = data
  assert.equal(frames.length, setup.intervals)
  assert.equal(data.limits.backend, api)
  const receipts = new Map(data.timings.map((t) => [t.frame, t]))
  assert.equal(receipts.size, data.timings.length)
  const ids = new Set()
  for (const f of frames) {
    assert.deepEqual(f.size, [(h * 16) / 9, h])
    assert.deepEqual(f.output, f.size)
    assert.ok(f.uploaded >= 0 && f.uploaded <= 16 * 2 ** 20)
    assert.ok(f.ms > 0)
    assert.equal(f.deviceGeneration, 1)
    assert.ok(!ids.has(f.submission))
    ids.add(f.submission)
    assert.equal(f.cost?.submissions.length, 1)
    assert.equal(f.cost.submissions[0].submission, f.submission)
    const timing = receipts.get(f.submission)
    assert.ok(timing, 'Missing timestamp receipt ' + f.submission)
    assert.equal(
      f.cost.missing,
      null,
      'Missing valid GPU interval for ' + f.submission + ': ' + f.cost.missing,
    )
    assert.equal(f.cost.gpu, timing.gpu)
    assert.ok(Number.isFinite(timing.gpu))
    assert.equal(f.trees, f.counts.boughs + f.counts.crowns + f.counts.moments)
  }
  assert.equal(data.ledger.generation, 1)
  assert.deepEqual(data.anomalies, { orphan: 0, duplicate: 0, late: 0 })
}
await onDevice(async (browser) => {
  await mkdir(base, { recursive: true })
  if (!calibration) {
    const log = await readFile(join(base, 'runs.jsonl'), 'utf8').catch((e) => {
      if (e.code === 'ENOENT') return ''
      throw e
    })
    const used = log
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line))
      .filter((row) => row.kind === 'reserve').length
    assert.ok(used + rounds * 4 <= 36, 'No full series left in the measurement budget')
  }
  // No overwriting a measured edition or replaying just one bad sample.
  await mkdir(dir, { recursive: calibration })
  const source = await readFile(fileURLToPath(await bundle()))
  await writeFile(join(dir, 'index.html'), source)
  const server = createServer((req, res) => {
    if (req.url?.split('?')[0] !== '/') {
      res.writeHead(404)
      res.end()
      return
    }
    res.writeHead(200, {
      'Content-Type': 'text/html;charset=utf-8',
      'Cache-Control': 'no-store',
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Cross-Origin-Embedder-Policy': 'require-corp',
    })
    res.end(source)
  })
  server.listen(0, '127.0.0.1')
  try {
    await once(server, 'listening')
    const root = 'http://127.0.0.1:' + server.address().port + '/'
    const config = {
      source: digest(source),
      label,
      transfer,
      browser: browser.version(),
      ...environment(),
      ...setup,
      rounds,
    }
    console.log(config)
    await file('environment.json', config)
    const summaries = []
    for (let r = 1; r <= rounds; r++)
      for (const api of ['webgpu', 'webgl2'])
        for (const h of [1080, 2160]) {
          const id = api + '-' + h + '-' + r
          if (!calibration) await record('reserve', { id, source: config.source })
          console.log('start', id)
          const page = await browser.newPage({
            viewport: { width: (h * 16) / 9, height: h },
            deviceScaleFactor: 1,
          })
          try {
            const errors = []
            page.on('pageerror', (e) => errors.push(String(e)))
            page.on('console', (msg) => {
              if (msg.type() === 'error') errors.push(msg.text().slice(0, 500))
            })
            await page.goto(
              root +
                '?api=' +
                api +
                '&h=' +
                h +
                '&seed=703&inspect=1&view=' +
                path +
                '&transfer=' +
                transfer,
            )
            await page.waitForFunction(() => window.copperbend?.state || document.body.dataset.error)
            const first = await page.evaluate(() => {
              if (document.body.dataset.error) throw Error(document.body.dataset.error)
              return {
                state: window.copperbend.state,
                readyMs: performance.now(),
                screen: [screen.width, screen.height, devicePixelRatio],
                isolated: crossOriginIsolated,
                userAgent: navigator.userAgent,
              }
            })
            const data = await page.evaluate(replay, setup)
            data.first = first
            data.errors = errors
            data.id = id
            data.date = new Date().toISOString()
            data.route = digest(JSON.stringify(data.frames.map((f) => [f.pose, f.time])))
            await writeFile(join(dir, id + '.json'), JSON.stringify(data))
            const stats = summarise(data)
            console.log(
              id,
              JSON.stringify({
                p95: stats.requested.p95,
                gpu: stats.gpu,
                cpu: stats.cpu.p95,
                bytes: stats.upload.p95,
                traffic: stats.transfer,
                missing: stats.missing,
                errors,
              }),
            )
            assert.equal(first.isolated, true)
            assert.ok(first.state.metrics['render.streaming.upload.bytes'] <= 16 * 2 ** 20)
            assert.deepEqual(errors, [])
            inspect(data, api, h)
            if (summaries.length) assert.equal(data.route, summaries[0].route)
            summaries.push({
              id,
              route: data.route,
              firstBytes: first.state.metrics['render.streaming.upload.bytes'],
              readyMs: first.readyMs,
              ...stats,
            })
            await file('summary.json', summaries)
            if (!calibration) await record('finished', { id, route: data.route })
          } catch (e) {
            if (!calibration) await record('failed', { id, message: String(e) })
            throw e
          } finally {
            await page.close()
          }
        }
  } finally {
    server.close()
  }
})
