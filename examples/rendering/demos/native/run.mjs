// node --import tsx examples/rendering/demos/native/run.mjs <fresh directory>
import { chromium } from 'playwright'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync, appendFileSync, mkdirSync, readdirSync } from 'node:fs'
import { resolve, extname, join } from 'node:path'
import { createServer } from 'node:http'
import { gzipSync } from 'node:zlib'
import { differencePoints } from './points.mjs'
import { withGpuLock, within } from '../../../../packages/rendering/tools/gpu-guard.ts'
const trace = process.argv[3] === '--pixels'
const dir = resolve(process.argv[2]),
  root = resolve(trace ? 'artifacts/v2/trace-build' : 'artifacts/v2/pair')
const save = (name, value) =>
  writeFileSync(join(dir, name), JSON.stringify(value, null, 2) + '\n', { flag: 'wx' })
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex')
const diagnostic = process.argv.includes('--smoke')
const cells = []
for (const api of ['webgpu', 'webgl2'])
  for (const height of diagnostic ? [1080] : [1080, 2160])
    for (const id of [1, 20]) {
      for (const version of diagnostic
        ? ['after']
        : height === 1080
          ? ['before', 'after']
          : ['after', 'before']) {
        cells.push({
          api,
          id,
          width: (height * 16) / 9,
          height,
          version,
          warm: diagnostic ? 2 : 18,
          frames: diagnostic ? 2 : 24,
        })
      }
    }
if (trace) {
  const paired = resolve(process.argv[4])
  cells.splice(0, cells.length, ...differencePoints(paired))
  if (!cells.length) throw Error('No D01 WebGPU differences above the display bound')
}
mkdirSync(dir, { recursive: true })
save('reservation.json', {
  stage: '03',
  diagnostic: diagnostic || trace,
  ...(trace && { purpose: 'Retained pixel replay only. Excluded from performance comparisons.' }),
  cells,
  started: new Date(),
  source: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
  reference: execFileSync('git', ['rev-parse', 'b2a160d0'], { encoding: 'utf8' }).trim(),
  input:
    'Warm-up paused at t=0, then KeyW for each 1/60 s tick. At most two submissions in flight. Final screenshot outside timings.',
  probe: sha(readFileSync(new URL('probe.mjs', import.meta.url))),
  bundles: Object.fromEntries(
    readdirSync(root, { recursive: true })
      .filter((f) => /\.(js|jpg|json|bin)$/.test(f))
      .sort()
      .map((f) => [f, sha(readFileSync(join(root, f)))]),
  ),
})
const note = (row) =>
  appendFileSync(join(dir, 'ledger.ndjson'), JSON.stringify({ ...row, at: new Date() }) + '\n')
const server = createServer((req, res) => {
  const name = resolve(root, '.' + new URL(req.url, 'http://127.0.0.1').pathname)
  if (!name.startsWith(root + '/') || !existsSync(name) || !extname(name)) {
    res.writeHead(404)
    res.end()
    return
  }
  const type =
    {
      '.html': 'text/html',
      '.css': 'text/css',
      '.js': 'application/javascript',
      '.jpg': 'image/jpeg',
      '.json': 'application/json',
      '.png': 'image/png',
      '.webp': 'image/webp',
    }[extname(name)] ?? 'application/octet-stream'
  res.writeHead(200, {
    'content-type': type,
    'cross-origin-opener-policy': 'same-origin',
    'cross-origin-embedder-policy': 'require-corp',
  })
  res.end(readFileSync(name))
})
try {
  await withGpuLock(async () => {
    await new Promise((done) => server.listen(0, '127.0.0.1', done))
    const browser = await chromium.launch({
      ...(existsSync(chromium.executablePath()) ? {} : { channel: 'chrome' }),
      chromiumSandbox: true,
      ignoreDefaultArgs: ['--enable-unsafe-swiftshader'],
    })
    try {
      save('environment.json', {
        browser: browser.version(),
        channel: existsSync(chromium.executablePath()) ? 'playwright' : 'chrome',
        hardware: execFileSync('sysctl', ['-n', 'machdep.cpu.brand_string'], {
          encoding: 'utf8',
        }).trim(),
        os: execFileSync('sw_vers', ['-productVersion'], { encoding: 'utf8' }).trim(),
      })
      for (const cell of cells) {
        const { id, width, height, api, version } = cell
        const tag = [api, 'D' + String(id).padStart(2, '0'), height, version].join('-')
        console.log('begin', tag)
        note({ tag, status: 'started' })
        const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 })
        const errors = []
        page.on('pageerror', (e) => errors.push(String(e)))
        page.on('console', (m) => {
          if (
            m.type() === 'error' ||
            (m.type() === 'warning' && /validation|device lost|swiftshader/i.test(m.text()))
          )
            errors.push(m.text() + ' ' + m.location().url)
        })
        try {
          await within(tag, 110000, async () => {
            await page.goto(
              'http://127.0.0.1:' +
                server.address().port +
                '/' +
                version +
                '/rendering/demos/index.html',
            )
            const result = await page.evaluate(async (c) => {
              try {
                return await window.sampleNative(c)
              } catch (e) {
                throw Error([e?.message, JSON.stringify(e?.data), e?.stack].join('\n'))
              }
            }, cell)
            if (!result || !result.rows?.length) throw Error('missing raw data')
            if (
              trace &&
              (result.pixelTrace?.samples?.length !== cell.points.length ||
                result.pixelTrace.frame !== result.rows.at(-1).n + cell.warm)
            )
              throw Error('Missing retained pixels or frame mismatch')
            const raw = gzipSync(JSON.stringify(result))
            writeFileSync(join(dir, tag + '.json.gz'), raw, { flag: 'wx' })
            const png = await page.screenshot({ path: join(dir, tag + '.png'), timeout: 15000 })
            await page.evaluate(() => window.disposeNative())
            if (errors.length) throw Error(errors.join('\n').slice(0, 3000))
            note({ tag, status: 'done', raw: sha(raw), png: sha(png) })
            console.log(
              'done',
              tag,
              result.gpu,
              result.wall,
              result.observations.length,
              result.rows.at(-1).geometry?.rasterPixels,
            )
          })
        } finally {
          await page.close()
        }
      }
    } finally {
      await browser.close()
    }
  })
} catch (e) {
  note({ status: 'stopped', reason: String(e).slice(0, 3500) })
  throw e
} finally {
  server.close()
}
