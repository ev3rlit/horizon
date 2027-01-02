/** One fresh browser per pass. The display clock is not available from RAF or queue submission. */
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { cpus } from 'node:os'
import { withGpuPage, type Page } from './gpu-page'
import { within } from './gpu-guard'
import type { Draw, RunKind, Submission } from './radiance-continuous-check'
import { sha, summarizeLedger } from './radiance-continuous-ledger'

type Api = 'webgpu' | 'webgl2'
type Screen = { draw(tick: number): Draw; dispose(): void }
type Host = typeof globalThis & { openScreen(api: Api): Promise<Screen> }
const entry = 'packages/rendering/tests/gpu/radiance-screen.entry.ts'
const [apiArg = 'all', trialArg = 'all', out = 'artifacts/radiance-continuous', mode = 'both'] =
  process.argv.slice(2)
if (
  !['webgpu', 'webgl2', 'all'].includes(apiArg) ||
  !['1', '2', '3', 'all'].includes(trialArg) ||
  !['motion', 'still', 'trace', 'both'].includes(mode)
)
  throw Error('Expected <webgpu|webgl2|all> <1|2|3|all> <output-directory> <motion|still|both|trace>')
function power() {
  if (process.platform !== 'darwin') return null
  try {
    return execFileSync('pmset', ['-g', 'batt'], { encoding: 'utf8' }).split('\n')[0]
  } catch {
    return null
  }
}
async function tracePage(page: Page) {
  const session = await page.context().newCDPSession(page)
  const events: unknown[] = []
  session.on('Tracing.dataCollected', ({ value }) => {
    for (const item of value) {
      if (
        /^(radiance-|DrawFrame$|DroppedFrame$|FramePresented|Display::DrawAndSwap|SwapBuffers|BufferPresented|Display::DidReceivePresentationFeedback)/.test(
          item.name,
        )
      )
        events.push(item)
    }
  })
  const stopped = new Promise<boolean>((resolve) =>
    session.once('Tracing.tracingComplete', (r) => resolve(r.dataLossOccurred)),
  )
  await session.send('Tracing.start', {
    categories: '-*,blink.user_timing,disabled-by-default-devtools.timeline.frame,viz',
    transferMode: 'ReportEvents',
  })
  return async () => {
    await session.send('Tracing.end')
    const lost = await stopped
    await session.detach()
    return { lost, events }
  }
}

async function run(api: Api, trial: number, kind: RunKind) {
  const session = randomUUID()
  const stem = join(out, api + '-' + trial + '-' + kind + '-' + session)
  let build = ''
  const start = new Date().toISOString()
  const began = performance.now()
  const commit = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
  const powerBefore = power()
  const sample = await withGpuPage(
    entry,
    async (page, { browser }) =>
      within(kind, 90000, async () => {
        const cdp = await browser.newBrowserCDPSession()
        const gpu = await cdp
          .send('SystemInfo.getInfo')
          .then((r) =>
            r.gpu.devices.map(({ vendorString, deviceString, driverVersion }) => ({
              vendorString,
              deviceString,
              driverVersion,
            })),
          )
          .catch(() => null)
        await cdp.detach()
        const stop = kind === 'trace' ? await tracePage(page) : null
        const browserSetupMs = performance.now() - began
        const capture = await page.evaluate(
          async ({ api, kind }) => {
            document.documentElement.style.cssText = 'margin:0;overflow:hidden'
            document.body.style.cssText = 'margin:0;overflow:hidden'
            const started = performance.now()
            const screen = await (globalThis as Host).openScreen(api)
            const opened = performance.now()
            const canvas = document.querySelector('canvas')
            if (!canvas) throw Error('Missing screen canvas')
            const rows: Submission[] = []
            const heap = performance as Performance & { memory?: { usedJSHeapSize: number } }
            try {
              for (let i = 0; ; i++) {
                const tick = kind === 'still' ? 719 : i
                const rafMs = await new Promise<number>((resolve) => requestAnimationFrame(resolve))
                if (kind === 'trace') performance.mark('radiance-' + i)
                const issueMs = performance.now()
                const draw = screen.draw(tick)
                const returnMs = performance.now()
                rows.push({
                  ...draw,
                  tick,
                  rafMs,
                  issueMs,
                  returnMs,
                  heapBytes: i % 60 === 0 ? (heap.memory?.usedJSHeapSize ?? null) : null,
                  width: canvas.width,
                  height: canvas.height,
                  visible: document.visibilityState === 'visible',
                })
                if (kind === 'still' ? rafMs - rows[0].rafMs >= 60000 : i === 719) break
              }
              // Allow the compositor to consume the last submission before teardown.
              // This is not evidence of completion or scanout.
              await new Promise<void>((done) =>
                requestAnimationFrame(() => requestAnimationFrame(() => done())),
              )
              const rect = canvas.getBoundingClientRect()
              return {
                rows,
                timeOrigin: performance.timeOrigin,
                openMs: opened - started,
                firstSubmitMs: rows[0].returnMs,
                openToFirstSubmitMs: rows[0].returnMs - started,
                viewport: [innerWidth, innerHeight],
                canvasCss: [rect.width, rect.height],
                devicePixelRatio,
                isolated: crossOriginIsolated,
                agent: navigator.userAgent,
              }
            } finally {
              screen.dispose()
            }
          },
          { api, kind },
        )
        const trace = stop ? await stop() : null
        return { ...capture, trace, browser: browser.version(), gpu, browserSetupMs }
      }),
    {
      gpu: 'profile',
      viewport: { width: 1920, height: 1080 },
      plugins: [
        {
          name: 'radiance-measure',
          setup(builder) {
            builder.onEnd((result) => {
              if (result.outputFiles?.length) build = sha(result.outputFiles[0].contents)
            })
          },
        },
      ],
    },
  )
  const metadata = {
    session,
    api,
    trial,
    kind,
    commit,
    build,
    start,
    entry,
    headless: true,
    host: {
      platform: process.platform,
      cpu: cpus()[0].model,
      node: process.version,
      powerBefore,
      powerAfter: power(),
    },
    seed: 703,
    simulationHz: 60,
    inputHash: sha(JSON.stringify(sample.rows.map((row) => row.tick))),
    view: 'standalone',
    diagnostic: kind === 'trace',
  }
  const { rows, trace, ...context } = sample
  const ledger = JSON.stringify({ ...metadata, ...context, rows, trace })
  await writeFile(stem + '.json', ledger, { flag: 'wx' })
  const summary = summarizeLedger(ledger)
  await writeFile(stem + '.summary.json', JSON.stringify(summary, null, 2) + '\n', { flag: 'wx' })
  console.log(
    JSON.stringify({
      stem,
      frames: rows.length,
      summary: summary.overall,
      raf: summary.raf,
      submit: summary.submit,
      display: summary.display,
    }),
  )
}
await mkdir(out, { recursive: true })
for (const api of ['webgpu', 'webgl2'] as const) {
  if (apiArg !== 'all' && apiArg !== api) continue
  if (mode === 'motion' || mode === 'both') {
    for (const trial of [1, 2, 3])
      if (trialArg === 'all' || trial === Number(trialArg)) await run(api, trial, 'motion')
  }
  if (mode === 'still' || mode === 'both')
    await run(api, trialArg === 'all' ? 1 : Number(trialArg), 'still')
  if (mode === 'trace') await run(api, trialArg === 'all' ? 1 : Number(trialArg), 'trace')
}
