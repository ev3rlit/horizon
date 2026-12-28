/** Device readback and independent restart comparison. Run serially under the renderer GPU guard. */
import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { setTimeout as delay } from 'node:timers/promises'
import { join, resolve } from 'node:path'
import { inflateSync } from 'node:zlib'
import {
  outputInputs,
  capture,
  resume,
  verify,
  type OutputJob,
} from '@everlight/cinematic-production/node'
import type { Result } from 'everlight-engine/result'
import { withGpuPage } from '../../packages/rendering/tools/gpu-page'

type Api = 'webgpu' | 'webgl2'
type Source = 'stage1' | 'take7'
type BrowserDriver = {
  start(api: Api, width: number, height: number, endpoint: string): void | Promise<void>
  retakeToken: string
  draw(frame: number, samples: 1 | 4, source: Source, amend: boolean): Promise<void>
}
const full = process.argv.includes('--full')
const small = process.argv.includes('--small')
const [width, height] = small ? [232, 100] : [1392, 600]
const samples = full ? 1 : 4
const amend = !full
const [first, end] = full ? [0, 2880] : [2568, 2616]
const interruption = 2592
const bytes = width * height * 3
const hash = (data: Uint8Array) => createHash('sha256').update(data).digest('hex')
const evidence = resolve(
  import.meta.dirname,
  '../../docs/features/cinematic-engine/evidence/03-integrated',
)
function get<T>(result: Result<T>): T {
  if (!result.ok) throw Error(JSON.stringify(result.error))
  return result.value
}

// One outstanding request per renderer. A consumed or expired path cannot be used for another frame.
async function receiver(origin: string) {
  let active: string | undefined
  let data: Buffer | undefined
  const server = createServer((req, res) => {
    if (
      !active ||
      req.url !== '/' + active ||
      req.headers.origin !== origin ||
      req.headers.host !== host
    ) {
      res.writeHead(403).end()
      return
    }
    res.setHeader('Access-Control-Allow-Origin', origin)
    res.setHeader('Cache-Control', 'no-store')
    if (req.method === 'OPTIONS') {
      res.setHeader('Access-Control-Allow-Methods', 'POST')
      res.setHeader('Access-Control-Allow-Headers', 'content-type')
      res.writeHead(204).end()
      return
    }
    if (req.method !== 'POST' || req.headers['content-length'] !== String(bytes)) {
      res.writeHead(400).end()
      return
    }
    active = undefined
    const body = Buffer.allocUnsafe(bytes)
    let n = 0
    req.on('data', (piece: Buffer) => {
      if (n + piece.length > bytes) {
        req.destroy()
        return
      }
      piece.copy(body, n)
      n += piece.length
    })
    req.on('error', () => res.destroy())
    req.on('end', () => {
      if (n !== bytes) {
        res.writeHead(400).end()
        return
      }
      data = body
      res.writeHead(204).end()
    })
  })
  let host = ''
  await new Promise<void>((done, reject) => server.once('error', reject).listen(0, '127.0.0.1', done))
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  host = '127.0.0.1:' + address.port
  return {
    endpoint: 'http://' + host,
    async receive(draw: (token: string) => Promise<void>) {
      data = undefined
      active = randomBytes(24).toString('hex')
      try {
        await draw(active)
        const rgb = data as Buffer | undefined
        assert.ok(rgb && rgb.length === bytes, 'Missing completed browser RGB POST')
        return rgb
      } finally {
        active = undefined
        data = undefined
      }
    },
    async close() {
      server.closeAllConnections()
      await new Promise<void>((done) => server.close(() => done()))
    },
  }
}

function pcm(frame: number) {
  const out = new Int16Array(4000)
  out[0] = frame + 1
  out[3999] = -frame - 1
  return out
}
function file(dir: string, frame: number, ext: string) {
  return join(dir, 'frames', String(frame).padStart(4, '0') + '.' + ext)
}
// verify() already checked all chunks, dimensions, CRCs and the unfiltered row layout.
function rgb(png: Buffer) {
  let offset = 8
  while (offset < png.length) {
    const length = png.readUInt32BE(offset)
    if (png.toString('ascii', offset + 4, offset + 8) === 'IDAT') {
      const payload = inflateSync(png.subarray(offset + 8, offset + 8 + length), {
        maxOutputLength: bytes + height,
      })
      const out = Buffer.allocUnsafe(bytes)
      const stride = width * 3
      for (let y = 0; y < height; y++) {
        const start = y * (stride + 1)
        assert.equal(payload[start], 0)
        payload.copy(out, y * stride, start + 1, start + stride + 1)
      }
      return out
    }
    offset += length + 12
  }
  throw Error('No image payload')
}
function metrics(hist: Float64Array) {
  const count = hist.reduce((s, n) => s + n, 0)
  let n = 0
  const p99 = hist.findIndex((value) => (n += value) >= count * 0.99)
  const mean = hist.reduce((s, n, i) => s + n * i, 0) / count
  assert.ok(mean <= 0.25 && p99 <= 1, JSON.stringify({ mean, p99, count }))
  return { mean, p99, count }
}
function compare(restarted: string, reference: string, delivered: Map<number, string>) {
  const spatial = new Float64Array(256),
    temporal = new Float64Array(511)
  let last: Int16Array | undefined,
    exact = 0
  const frames = []
  const streams = [createHash('sha256'), createHash('sha256')]
  for (let frame = first; frame < end; frame++) {
    const a = readFileSync(file(restarted, frame, 'png')),
      b = readFileSync(file(reference, frame, 'png'))
    const digestA = hash(a),
      digestB = hash(b)
    streams[0].update(digestA)
    streams[1].update(digestB)
    const x = rgb(a)
    assert.equal(hash(x), delivered.get(frame), 'Published pixels differ at ' + frame)
    assert.deepEqual(readFileSync(file(restarted, frame, 'pcm')), Buffer.from(pcm(frame).buffer))
    if (!full || [first, interruption - 1, interruption, interruption + 1, end - 1].includes(frame))
      frames.push({ frame, restarted: digestA, reference: digestB })
    if (digestA === digestB) {
      exact++
      spatial[0] += bytes
      if (last) for (const delta of last) temporal[Math.abs(delta)]++
      else if (frame !== first) temporal[0] += bytes
      last = undefined
      continue
    }
    const y = rgb(b),
      delta = new Int16Array(bytes)
    for (let i = 0; i < bytes; i++) {
      const d = x[i] - y[i]
      delta[i] = d
      spatial[Math.abs(d)]++
      if (frame !== first) temporal[Math.abs(d - (last?.[i] ?? 0))]++
    }
    last = delta
  }
  const a = readFileSync(join(restarted, 'audio.wav')),
    b = readFileSync(join(reference, 'audio.wav'))
  assert.ok(a.equals(b), 'The uninterrupted audio stream differs')
  return {
    exact,
    spatial: metrics(spatial),
    temporal: metrics(temporal),
    audio: hash(a),
    streams: streams.map((h) => h.digest('hex')),
    frames,
  }
}

async function exercise(api: Api) {
  const root = mkdtempSync(join(tmpdir(), 'cine-device-'))
  const job: OutputJob = {
    schema: 'cinematic.job.1',
    destination: join(root, 'resumed'),
    scene: 'testScene',
    source: 'take7',
    revision: '7',
    view: 'main',
    api,
    width,
    height,
    samples,
    cuts: [0, 240, 1080, 1800],
    frameRange: [first, end],
    metadata: {
      amend,
      profile: full ? 'display-reinhard-rgb8' : 'display-rgb8',
      pcm: 'stereo-frame-index',
    },
  }
  const control = { ...job, destination: join(root, 'reference') }
  try {
    return await withGpuPage(
      resolve(import.meta.dirname, 'retake.entry.ts'),
      async (page, { browser, url }) => {
        const sink = await receiver(new URL(url).origin)
        try {
          let sessions = 0
          async function start() {
            if (sessions++) await page.reload({ waitUntil: 'load' })
            await page.evaluate(
              ({ api, width, height, endpoint }) =>
                (window as unknown as BrowserDriver).start(api, width, height, endpoint),
              { api, width, height, endpoint: sink.endpoint },
            )
          }
          async function draw(frame: number, n: 1 | 4, source: Source, edit: boolean) {
            return sink.receive((token) =>
              page.evaluate(
                async ({ frame, n, source, edit, token }) => {
                  const driver = window as unknown as BrowserDriver
                  driver.retakeToken = token
                  await driver.draw(frame, n, source, edit)
                },
                { frame, n, source, edit, token },
              ),
            )
          }
          const delivered = new Map<number, string>()
          const abort = new AbortController()
          let pass: 'interrupt' | 'resume' | 'control' = 'interrupt'
          const warmups: { phase: string; checkpoint: number; first: number }[] = []
          const ports = {
            inputs: outputInputs({
              source: hash(readFileSync(resolve(import.meta.dirname, 'fixture.ts'))),
              edit: { amend },
              plan: hash(readFileSync(resolve(evidence, '../../fixtures/02/scene.json'))),
              assets: hash(readFileSync(resolve(import.meta.dirname, 'stage.ts'))),
              renderer: {
                api,
                bundle: hash(
                  new Uint8Array(await (await fetch(new URL('/bundle.js', url))).arrayBuffer()),
                ),
              },
            }),
            authorize: () => true,
            warmup: (checkpoint: number, first: number) => {
              warmups.push({ phase: pass, checkpoint, first })
            },
            frame: async (frame: number) => {
              if (pass === 'interrupt' && frame === interruption) {
                abort.abort()
                throw Error('Intentional interruption before 2592')
              }
              const pixels = await draw(frame, samples, 'take7', amend)
              if (pass !== 'control') {
                assert.ok(!delivered.has(frame), 'Repeated frame ' + frame)
                delivered.set(frame, hash(pixels))
              }
              if (full && frame % 240 === 0) console.log(api, pass, frame)
              return { rgb: pixels, pcm: pcm(frame) }
            },
          }
          const before = performance.now()
          await start()
          const interrupted = await capture(job, { ...ports, signal: abort.signal })
          assert.ok(
            !interrupted.ok && interrupted.error.code === 'cine.cancelled',
            JSON.stringify(interrupted),
          )
          assert.equal(delivered.size, interruption - first)
          assert.ok(existsSync(file(job.destination, interruption - 1, 'json')))
          assert.ok(!existsSync(file(job.destination, interruption, 'json')))
          assert.ok(!existsSync(join(job.destination, 'result.json')))
          pass = 'resume'
          await start()
          const resumed = get(await resume(job, ports))
          assert.equal(resumed.reused, interruption - first)
          assert.equal(resumed.written, end - interruption)
          assert.equal(get(await verify(resumed.manifest)).samplesPerChannel, (end - first) * 2000)
          assert.equal(new Set(delivered.values()).size > 1, true, 'Static frame sequence')
          pass = 'control'
          await start()
          const reference = get(await capture(control, ports))
          assert.equal(reference.written, end - first)
          assert.equal(get(await verify(reference.manifest)).key, resumed.key)
          const comparison = compare(job.destination, control.destination, delivered)
          await start()
          const take = await draw(interruption, 1, 'take7', false)
          const stage = await draw(interruption, 1, 'stage1', false)
          let distinctPixels = 0
          for (let i = 0; i < bytes; i += 3)
            if (take[i] !== stage[i] || take[i + 1] !== stage[i + 1] || take[i + 2] !== stage[i + 2])
              distinctPixels++
          assert.ok(distinctPixels > 0, 'Stage and take produced identical images')
          return {
            api,
            browser: browser.version(),
            width,
            height,
            frameRange: job.frameRange,
            samples,
            amend,
            key: resumed.key,
            profiles: job.metadata,
            sessions,
            warmups,
            resumed: {
              interruption,
              reused: resumed.reused,
              written: resumed.written,
              samplesPerChannel: resumed.samplesPerChannel,
            },
            comparison,
            probe: {
              frame: interruption,
              samples: 1,
              take7: hash(take),
              stage1: hash(stage),
              distinctPixels,
            },
            elapsedMs: performance.now() - before,
          }
        } finally {
          await sink.close()
        }
      },
    )
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}
// Another suite can acquire the shared device between backends. Wait only
// before opening a page. Never repeat a failed frame or break an existing lock.
async function whenAvailable(api: Api) {
  const deadline = performance.now() + 10 * 60_000
  while (true) {
    try {
      return await exercise(api)
    } catch (error) {
      if (
        !(error instanceof Error) ||
        !/^(GPU lock is held by |A GPU test or headless browser is already in use, pid )/.test(
          error.message,
        ) ||
        performance.now() >= deadline
      )
        throw error
      await delay(3000)
    }
  }
}
mkdirSync(evidence, { recursive: true })
const only = process.argv.find((a) => a.startsWith('--api='))?.slice(6)
if (only && only !== 'webgpu' && only !== 'webgl2')
  throw new Error('Expected --api=webgpu or --api=webgl2')
for (const api of ['webgpu', 'webgl2'] as const) {
  if (only && only !== api) continue
  const report = await whenAvailable(api)
  const suffix = (small ? '-small' : '') + (full ? '-full' : '')
  writeFileSync(
    join(evidence, api + '-retake' + suffix + '.json'),
    JSON.stringify(report, null, 2) + '\n',
  )
  console.log(api, report.width, report.height, report.resumed, report.comparison.exact, report.probe)
}
