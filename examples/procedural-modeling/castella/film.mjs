// From the repository root, run node --import tsx examples/procedural-modeling/castella/film.mjs [--portrait] [--proof]
import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { execFileSync } from 'node:child_process'
import { watch } from 'node:fs'
import { mkdir, rename } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { createServer } from 'vite'
import { withGpuLock } from '../../../packages/rendering/tools/gpu-guard.ts'
import { duration } from './growth.ts'

const proof = process.argv.includes('--proof')
const portrait = process.argv.includes('--portrait')
const shot = portrait ? 'giraffe-portrait' : 'giraffe-growth'
const root = fileURLToPath(new URL('.', import.meta.url))
const dir = resolve('artifacts', shot, proof ? 'proof' : 'frames')
const fps = 30,
  samples = proof ? 3 : portrait ? 5 : 8
const size = proof ? [1120, 840] : portrait ? [1600, 1200] : [1920, 1440]
const frames = proof
  ? portrait
    ? [0, 5.5, 8.95, 9.6, 11.9]
    : [0, 2.9, 5.5, 8.7, 11.9]
  : Array.from({ length: duration * fps }, (_, i) => i / fps)
const paths = (await import('../../../tsconfig.json', { with: { type: 'json' } })).default
  .compilerOptions.paths
await mkdir(dir, { recursive: true })
// Other captures on this workstation release the shared lock between shots.
async function record(job) {
  const end = Date.now() + 3600000
  for (;;) {
    try {
      return await withGpuLock(job)
    } catch (error) {
      if (
        !/^(GPU lock is held by |A GPU test or headless browser is already in use)/.test(
          error.message,
        ) ||
        Date.now() >= end
      )
        throw error
      const held = error.cause?.path
      if (!held) {
        await delay(800)
        continue
      }
      // Polling can miss the gap between two consecutive captures. Wait
      // for the owner's unlock, then request admission through the same guard.
      await new Promise((resolve) => {
        let watcher
        const timer = setTimeout(done, 120000)
        function done() {
          clearTimeout(timer)
          watcher?.close()
          resolve()
        }
        try {
          watcher = watch(held, done)
          watcher.on('error', done)
        } catch {
          done()
        }
      })
    }
  }
}
await record(async () => {
  const server = await createServer({
    root,
    configFile: false,
    cacheDir: resolve('artifacts/giraffe-growth/.vite-film'),
    // The HTML is supplied by Playwright, so discovery must start at the actual viewer.
    optimizeDeps: { entries: ['film.ts'], include: ['zod'] },
    resolve: {
      tsconfigPaths: true,
      alias: Object.entries(paths)
        .filter(([name]) => !name.includes('*'))
        .map(([name, [file]]) => ({ find: new RegExp('^' + name + '$'), replacement: resolve(file) })),
    },
    server: { host: '127.0.0.1', hmr: false, fs: { allow: [resolve('.')] } },
    logLevel: 'error',
  })
  let browser
  try {
    await server.listen()
    const url = server.resolvedUrls.local[0]
    browser = await chromium.launch({ channel: 'chrome', headless: true, chromiumSandbox: true })
    const page = await browser.newPage({ viewport: { width: size[0], height: size[1] } })
    page.on('pageerror', (e) => console.error(e.message))
    page.on('console', (e) => {
      if (e.type() === 'error') console.error(e.text().slice(0, 400))
    })
    await page.route(url + 'film.html', (route) =>
      route.fulfill({
        contentType: 'text/html',
        body: '<!doctype html><body style="margin:0;overflow:hidden"><canvas style="width:100vw;height:100vh;display:block"></canvas>',
      }),
    )
    await page.goto(url + 'film.html')
    const adapter = await page.evaluate(
      async ({ dim, portrait }) => {
        const { film } = await import('./film.ts')
        window.film = await film(document.querySelector('canvas'), dim, portrait)
        return window.film.adapter
      },
      { dim: size, portrait },
    )
    console.log(adapter, size, samples)
    for (const [n, t] of frames.entries()) {
      await page.evaluate(async ([t, s]) => window.film.expose(t, s), [t, samples])
      await page.screenshot({
        type: 'jpeg',
        quality: 98,
        path: join(dir, String(n).padStart(4, '0') + '.jpg'),
      })
      if (proof || n % 20 === 0) console.log(n, t, new Date().toISOString())
    }
    const freed = await page.evaluate(() => window.film.close())
    assert.equal(freed.handles, 0)
    assert.ok(Object.values(freed.live).every((n) => n === 0))
  } finally {
    await browser?.close()
    await server.close()
  }
})
if (!proof) {
  const dest = join(dir, '..', shot)
  execFileSync('ffmpeg', [
    '-nostdin',
    '-loglevel',
    'error',
    '-y',
    '-framerate',
    String(fps),
    '-i',
    join(dir, '%04d.jpg'),
    '-frames:v',
    String(frames.length),
    '-an',
    '-c:v',
    'libx264',
    '-crf',
    '15',
    '-preset',
    'medium',
    '-vf',
    'scale=in_color_matrix=bt601:out_color_matrix=bt709:out_range=tv,format=yuv420p,eq=saturation=1.17:contrast=1.08',
    '-colorspace',
    'bt709',
    '-color_primaries',
    'bt709',
    '-color_trc',
    'bt709',
    '-pix_fmt',
    'yuv420p',
    '-movflags',
    '+faststart',
    dest + '.part.mp4',
  ])
  await rename(dest + '.part.mp4', dest + '.mp4')
}
