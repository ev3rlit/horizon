/** Original editor / standalone viewer mounted by Vite with the 03 test scene.
 * The initial diagnostic readback belongs to the viewer's first draw. Continuous
 * intervals keep the exact same view alive and run without readback. */
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync, mkdirSync, renameSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { chromium } from 'playwright'
import { createServer } from 'vite'
import { withGpuLock, within } from '../gpu-guard'
import { waitForSlot } from './slot'
import { inspectSubmissions, type Submission } from '../radiance-continuous-check'
import { sha } from '../radiance-continuous-ledger'
import type { Receipt, openScene } from '../../tests/gpu/radiance-screen-hosts.entry'
import { command, courses, type Course, type Driver, type prepare } from './foreground'
type Host = typeof globalThis & {
  stream: Awaited<ReturnType<typeof openScene>>['stream']
  prepare?: typeof prepare
}

const [api, trial, host, phase] = process.argv.slice(2)
type Fixed = 'patch' | 'replace'
assert(api === 'webgpu' || api === 'webgl2')
assert(['1', '2', '3'].includes(trial))
assert(host === 'editor' || host === 'standalone')
assert(phase === 'motion' || phase === 'still')
const kind = phase
const editor = host === 'editor'
const fixture = resolve('packages/rendering/tests/gpu/radiance-screen-hosts.entry.ts')
const driver = resolve('packages/rendering/tools/radiance-04/foreground.ts')
const main = resolve('examples/rendering/radiance-band/viewer.ts')
const identifier = 'virtual:radiance-frame-test'
const mode = process.argv[6]
if (mode === 'series') {
  // One guard per host, API and pass. Open a fresh application and browser
  // on every route. A partial batch can resume without overwriting results.
  const base = process.argv[7],
    routes = process.argv.slice(8)
  assert(base && kind === 'motion')
  if (routes.length === 1) assert.equal(routes[0], 'replace')
  else assert.deepEqual(routes.toSorted(), ['default', 'patch', 'replace'])
  const order = trial === '2' ? courses.toReversed() : courses
  const jobs = order
    .flatMap((course) =>
      routes.map((route) => {
        assert(route === 'patch' || route === 'replace' || route === 'default')
        const fixed: Fixed | undefined = route === 'default' ? undefined : route
        const directory = resolve(base, fixed ?? '.')
        mkdirSync(directory, { recursive: true })
        const path = resolve(
          directory,
          'foreground-' + api + '-' + trial + '-' + host + '-' + course + '.json',
        )
        return { course, fixed, path }
      }),
    )
    .filter((job) => !existsSync(job.path))
  if (jobs.length) {
    await waitForSlot()
    await withGpuLock(async () => {
      for (const { course, fixed, path } of jobs) {
        assert(!existsSync(path))
        console.log('starting', path)
        const data = await session(course, fixed)
        writeFileSync(path + '.partial', data + '\n')
        renameSync(path + '.partial', path)
      }
    })
  }
} else {
  const course = mode as Course | undefined,
    fixed = process.argv[7]
  assert(fixed === undefined || (course && (fixed === 'patch' || fixed === 'replace')))
  assert(course === undefined || (kind === 'motion' && courses.includes(course)))
  await waitForSlot()
  console.log(await withGpuLock(() => session(course, fixed)))
}
async function session(course?: Course, fixed?: Fixed) {
  const server = await createServer({
    configFile: editor ? 'packages/editor/vite.config.ts' : 'examples/rendering/demos/vite.config.ts',
    server: { host: '127.0.0.1', port: 0, strictPort: false, open: false },
    optimizeDeps: { entries: [editor ? 'index.html' : 'rendering/radiance-band/index.html'] },
    logLevel: 'error',
    plugins: [
      {
        name: 'radiance-host-stream',
        enforce: 'pre',
        resolveId(id, importer) {
          if (id === './scene' && importer === main) return identifier
          if (id === 'radiance-host-fixture') return fixture
          if (id === 'radiance-host-foreground') return driver
        },
        load(id) {
          if (id === identifier)
            return (
              (course
                ? "import {prepare} from 'radiance-host-foreground';globalThis.prepare=prepare;"
                : '') +
              "import {openScene as open} from 'radiance-host-fixture';export async function openScene(...args){const scene=await open(...args);globalThis.stream=scene.stream;return scene}"
            )
        },
      },
    ],
  })
  try {
    await server.listen()
    const url = server.resolvedUrls?.local[0]
    assert(url)
    const browser = await chromium.launch({
      chromiumSandbox: true,
      args: ['--enable-webgpu-developer-features'],
      ignoreDefaultArgs: ['--enable-unsafe-swiftshader'],
      ...(process.env.CHROMIUM_PATH
        ? { executablePath: process.env.CHROMIUM_PATH }
        : existsSync(chromium.executablePath())
          ? {}
          : { channel: 'chrome' }),
    })
    try {
      const page = await browser.newPage({
        viewport: { width: 1960, height: 1560 },
        deviceScaleFactor: 1,
      })
      const errors: string[] = []
      page.on('pageerror', (err) => errors.push(err.message))
      page.on('console', (msg) => {
        if (msg.type() === 'error') errors.push(msg.text())
      })
      const session = randomUUID(),
        started = performance.now()
      const route = editor ? '?sample=radiance-band&api=' : 'rendering/radiance-band/?api='
      await page.goto(url + route + api)
      const canvas = page.locator('.band-lab[data-revision="1"] canvas')
      await canvas.waitFor()
      const readyMs = performance.now() - started
      const box = await canvas.boundingBox()
      assert(box && box.width === 1920 && box.height === 1080)
      const result = await within('viewer frames', 92000, () =>
        canvas.evaluate(
          async (node, { kind, course, trial, fixed }) => {
            const canvas = node as HTMLCanvasElement
            const first = JSON.parse(canvas.dataset.receipt!) as Receipt
            const rows: Submission[] = []
            const { stream, prepare } = globalThis as Host
            const driver = course ? prepare!(course, trial, fixed) : undefined
            const observations: ReturnType<Driver['step']>[] = []
            const heap = performance as Performance & { memory?: { usedJSHeapSize: number } }
            for (let i = 0; ; i++) {
              const tick = kind === 'motion' ? i : 719
              const rafMs = await new Promise<number>((ok) => requestAnimationFrame(ok))
              const issueMs = performance.now()
              if (driver) observations.push(driver.step(tick))
              const draw = stream(tick)
              const returnMs = performance.now()
              rows.push({
                ...draw,
                issueMs,
                rafMs,
                returnMs,
                tick,
                heapBytes: i % 60 === 0 ? (heap.memory?.usedJSHeapSize ?? null) : null,
                width: canvas.width,
                height: canvas.height,
                visible: document.visibilityState === 'visible',
              })
              if (kind === 'motion' ? i === 719 : rafMs - rows[0].rafMs >= 60000) break
            }
            return {
              rows,
              first,
              ratio: devicePixelRatio,
              timeOrigin: performance.timeOrigin,
              ...(driver ? { observations, setup: driver.setup } : {}),
            }
          },
          { kind, course, trial: Number(trial), fixed },
        ),
      )
      assert.equal(result.ratio, 1)
      assert.deepEqual(errors, [])
      assert.equal(result.first.frame + 1, result.rows[0].frame)
      const summary = inspectSubmissions(kind, streamTimers(result.rows))
      return JSON.stringify({
        api,
        trial: Number(trial),
        host,
        kind,
        session,
        browser: browser.version(),
        readyMs,
        ...(course
          ? {
              course,
              movement: sha(
                readFileSync(driver, 'utf8') +
                  readFileSync(resolve('packages/rendering/tools/radiance-04/movement.ts'), 'utf8'),
              ),
              commands: sha(JSON.stringify(result.rows.map((r) => command(course, r.tick)))),
            }
          : {}),
        seed: 703,
        hz: 60,
        box,
        fixture: sha(readFileSync(fixture)),
        inputHash: sha(JSON.stringify(result.rows.map((r) => r.tick))),
        ...result,
        summary,
      })
    } finally {
      await browser.close()
    }
  } finally {
    await server.close()
  }
}
function streamTimers(rows: Submission[]) {
  return rows.map((row) =>
    row.gpuFrame !== null && row.gpuFrame < rows[0].frame
      ? { ...row, gpuFrame: null, gpuMs: null }
      : row,
  )
}
