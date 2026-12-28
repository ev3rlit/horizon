// The exact production builds, served on the engine's locked single-tab harness.
// No development overlay, source substitution or simulated renderer.
import { execFileSync } from 'node:child_process'
import { readFileSync, mkdirSync, writeFileSync, readdirSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { withGpuPage, type Page } from '../../../packages/rendering/tools/gpu-page'
import { within } from '../../../packages/rendering/tools/gpu-guard'
import { checkGpuProcesses } from '../verify-processes'
import type { Api } from './viewport'

type Host = 'editor' | 'example' | 'file'
const wait = 15000
const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
function fingerprint(root: string) {
  const files = [
    'index.html',
    ...readdirSync(join(root, 'assets'))
      .sort()
      .map((name) => 'assets/' + name),
  ]
  return Object.fromEntries(files.map((f) => [f, sha(readFileSync(join(root, f)))]))
}
export async function session(
  args: string[],
  work: (run: Run) => Promise<void>,
  measure = false,
  snapshot?: string,
) {
  const [host, api, path] = args
  if (
    !path ||
    (host !== 'example' && host !== 'editor' && host !== 'file') ||
    (api !== 'webgl2' && api !== 'webgpu')
  )
    throw Error('Expected editor|example|file webgl2|webgpu output-dir')
  const source = resolve(snapshot ?? '.')
  const root = resolve(source, host === 'editor' ? 'packages/editor/dist' : 'artifacts/pickup/example')
  const standalone = resolve(source, 'artifacts/pickup/standalone/Pickup.html')
  const revision = snapshot ? readFileSync(join(source, 'revision'), 'utf8').trim() : undefined
  if (snapshot && !/^[a-f0-9]{40}$/.test(revision ?? '')) throw Error('Missing build revision')
  const folder = resolve(path)
  const report: Record<string, unknown> = {
    host,
    api,
    measure,
    revision,
    build: host === 'file' ? { 'Pickup.html': sha(readFileSync(standalone)) } : fingerprint(root),
    head: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
    changes: execFileSync('git', ['status', '--short'], { encoding: 'utf8' }),
    started: new Date().toISOString(),
  }
  mkdirSync(folder)
  function step(phase: string, data?: unknown) {
    if (data !== undefined) report[phase] = data
    report.phase = phase
    writeFileSync(join(folder, 'report.json'), JSON.stringify(report, null, 2))
    console.log(phase)
  }
  step('preflight')
  try {
    checkGpuProcesses()
    await withGpuPage(
      { contents: 'export {}', resolveDir: root },
      async (page, { browser, url }) => {
        page.setDefaultTimeout(wait)
        report.chrome = browser.version()
        const base = url + 'pickup/'
        await page.route(base + '**', async (route) => {
          const name = new URL(route.request().url()).pathname.slice('/pickup/'.length) || 'index.html'
          if (!/^(index\.html|assets\/[a-zA-Z0-9_.-]+)$/.test(name)) return route.abort()
          await route.fulfill({ path: join(root, name) })
        })
        const canvas = page.locator('.tp-stage canvas')
        const click = async (label: string) => {
          await page.getByRole('button', { name: label, exact: true }).click()
        }
        const waitPhase = async (phase: string, bed?: number, timeout = wait) => {
          await page.waitForFunction(
            ([desired, value]) => {
              const d = document.querySelector<HTMLCanvasElement>('.tp-stage canvas')?.dataset
              if (d?.phase === 'error')
                throw Error(document.querySelector('[role=alert]')?.textContent ?? 'Unexpected error')
              return (
                !!d &&
                (desired === 'drawn'
                  ? ['detail', 'settled'].includes(d.phase ?? '')
                  : d.phase === desired) &&
                (value === undefined || Number(d.bed) === value)
              )
            },
            [phase, bed] as const,
            { timeout },
          )
        }
        const snap = async (name: string, frameOnly = false) => {
          const path = join(folder, name + '.png')
          const bytes = frameOnly
            ? await canvas.screenshot({ path })
            : await page.screenshot({ path, timeout: wait })
          step(name, {
            sha256: sha(bytes),
            frameOnly,
            state: await canvas.evaluate((c) => ({ ...c.dataset })),
          })
        }
        const location = base + '?sample=pickup&api=' + api + (measure ? '&measure=1' : '')
        step('launch')
        if (host === 'file') {
          const file = pathToFileURL(standalone)
          if (api === 'webgpu') file.searchParams.set('api', api)
          if (measure) file.searchParams.set('measure', '1')
          await page.context().setOffline(true)
          await page.goto(file.href)
        } else if (host === 'editor' && api === 'webgl2' && !measure) {
          await page.goto(base + '?project=open')
          await page.screenshot({ path: join(folder, 'projects.png') })
          await page.getByRole('link', { name: 'TALUS 픽업트럭' }).click()
        } else await page.goto(location)
        await within('open', 55000, () => waitPhase('drawn', undefined, 55000))
        await waitPhase('settled')
        const adapter = await page.locator('.tp-adapter').getAttribute('title')
        if (!adapter) throw Error('No hardware adapter')
        step('ready', {
          adapter,
          viewport: await canvas.boundingBox(),
          api: await page.locator('.tp-adapter').innerText(),
        })
        await work({ page, folder, click, waitPhase, snap, step, host, api })
        if (await page.locator('[role=alert]').count()) throw Error('Stopped viewport')
      },
      { viewport: { width: 1560, height: 940 } },
    )
    step('complete')
  } catch (error) {
    report.last = report.phase
    step('stopped', String(error))
    throw error
  }
}
export type Run = {
  page: Page
  folder: string
  host: Host
  api: Api
  click: (label: string) => Promise<void>
  waitPhase: (phase: string, bed?: number, timeout?: number) => Promise<void>
  snap: (name: string, frameOnly?: boolean) => Promise<void>
  step: (phase: string, data?: unknown) => void
}
