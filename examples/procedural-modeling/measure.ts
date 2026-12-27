// One invocation consumes at most one of six trials. Reuse the directory for both APIs.
// node --import tsx examples/procedural-modeling/measure.ts <directory> webgl2|webgpu
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs'
import { hostname, platform, release, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { PNG } from 'pngjs'
import { withGpuPage } from '../../packages/rendering/tools/gpu-page'
import {
  acquireLock,
  checkEdit,
  nextAttempt,
  p95,
  readDisplay,
  summary,
  within,
  type Api,
} from './measure-evidence'
import type { Adapter, DrawRecord } from './measure-page'
import { camera, initial, size, widths } from './measure-scene'

function fixed() {
  const cwd = fileURLToPath(new URL('../../', import.meta.url))
  const inputs = [
    'packages/engine/src',
    'packages/rendering/src',
    'packages/rendering/tools/gpu-page.ts',
    'examples/procedural-modeling',
    'docs/features/procedural-modeling/armor.source.json',
    'package.json',
    'package-lock.json',
    'tsconfig.json',
  ]
  const changes = execFileSync(
    'git',
    ['status', '--porcelain', '--untracked-files=all', '--', ...inputs],
    {
      cwd,
      encoding: 'utf8',
    },
  )
  if (changes) throw Error('B01 measurement inputs differ from HEAD\n' + changes)
  return {
    build: execFileSync('git', ['rev-parse', 'HEAD'], { cwd, encoding: 'utf8' }).trim(),
    scene: 'B01',
    seed: initial.seed,
    initial,
    size,
    camera,
    widths,
    machine: hostname(),
    os: platform() + ' ' + release(),
    node: process.version,
    clock:
      'Host input acceptance to first verified compositor screenshot, including capture overhead (ms).',
  }
}
type Sample = {
  revision: number
  accepted: number
  draw?: DrawRecord
  image?: string
  display?: ReturnType<typeof readDisplay>
  confirmed?: number
  elapsed?: number
}
type Report = {
  api: Api
  config: ReturnType<typeof fixed>
  stamp: string
  status: 'running' | 'failed' | 'complete'
  stage: string
  samples: Sample[]
  lastConfirmed?: number
  error?: string
  resume?: string
  browser?: string
  adapter?: Adapter
  p95?: number
}

async function run(base: string, api: Api) {
  mkdirSync(base, { recursive: true })
  const previous: Report[] = readdirSync(base)
    .filter((name) => /^(webgl2|webgpu)-\d+$/.test(name))
    .sort()
    .map((name) => JSON.parse(readFileSync(join(base, name, 'run.json'), 'utf8')))
  const config = fixed()
  const id = nextAttempt(api, previous)
  if (previous.some((r) => JSON.stringify(config) !== JSON.stringify(r.config)))
    throw Error('Build or fixture changed')
  const dir = join(base, id)
  mkdirSync(dir)
  const report: Report = {
    api,
    config,
    status: 'running',
    stamp: new Date().toISOString(),
    stage: 'lock',
    samples: [],
  }
  function save(stage: string) {
    report.stage = stage
    writeFileSync(join(dir, 'pending.json'), JSON.stringify(report, null, 2) + '\n')
    renameSync(join(dir, 'pending.json'), join(dir, 'run.json'))
  }
  save('lock')
  const lock = join(tmpdir(), 'everlight-execution-gpu.lock')
  let releaseLock: (() => void) | undefined
  try {
    releaseLock = acquireLock(lock, { pid: process.pid, api, id, dir })
    save('process check')
    const processes = execFileSync('ps', ['-ax', '-o', 'pid=,args='], { encoding: 'utf8' })
    const busy = processes
      .split('\n')
      .find(
        (line) =>
          /^\s*\d+\s+(?:\S*\/)?node\s+.*(?:tests\/gpu\/|tools\/render\.ts)/.test(line) ||
          /^\s*\d+\s+[^;]*?(?:chrome|chromium)[^;]*? --headless/i.test(line),
      )
    if (busy) throw Error('GPU process already running: ' + busy.match(/\d+/)?.[0])
    save('browser')
    await withGpuPage(
      fileURLToPath(new URL('./measure-page.ts', import.meta.url)),
      async (page, { browser }) => {
        report.browser = browser.version()
        save('device')
        report.adapter = await within('device', 25000, () =>
          page.evaluate<Adapter>('globalThis.openB01(' + JSON.stringify(api) + ')'),
        )
        if (
          previous.some(
            (r) =>
              r.browser !== report.browser ||
              (r.api === api && JSON.stringify(r.adapter) !== JSON.stringify(report.adapter)),
          )
        )
          throw Error('Browser or adapter changed')
        for (const revision of widths.keys()) {
          save('display ' + revision)
          const sample: Sample = { revision, accepted: performance.now() }
          report.samples.push(sample)
          let png: Buffer | undefined
          try {
            const limit = revision === 0 ? 55000 : 15000
            await within('display ' + revision, limit, async () => {
              sample.draw = await page.evaluate<DrawRecord>('globalThis.drawB01(' + revision + ')')
              png = await page.screenshot({ timeout: 15000 })
              sample.display = readDisplay(PNG.sync.read(png))
              checkEdit(revision, sample.draw.geometry, sample.display)
              sample.confirmed = performance.now()
              sample.elapsed = sample.confirmed - sample.accepted
              if (sample.elapsed > limit) throw Error('Display confirmation timed out')
              report.lastConfirmed = revision
            })
          } finally {
            if (png) {
              sample.image = revision + '.png'
              writeFileSync(join(dir, sample.image), png)
            }
            save(report.stage)
          }
        }
        save('release')
        await within('release', 15000, () => page.evaluate('globalThis.closeB01()'))
      },
      { viewport: { width: size[0], height: size[1] } },
    )
    report.p95 = p95(report.samples.slice(1).map((s) => s.elapsed!))
    report.status = 'complete'
    save('complete')
    const totals = summary([...previous, report])
    writeFileSync(join(base, 'summary.json'), JSON.stringify(totals, null, 2) + '\n')
    console.log(id, totals)
  } catch (error) {
    report.status = 'failed'
    report.error = String(error)
    report.resume =
      'Stop. Preserve this trial, its last confirmed revision and the shared run count. Investigate the failure before any further device work.'
    if (!releaseLock && report.stage === 'lock') {
      try {
        report.error += ' owner ' + readFileSync(lock, 'utf8')
      } catch {
        /* Lock released by its owner. */
      }
    }
    save(report.stage)
    throw error
  } finally {
    releaseLock?.()
  }
}

const [, , base, api] = process.argv
if (!base || (api !== 'webgpu' && api !== 'webgl2')) throw Error('measure.ts <directory> webgl2|webgpu')
await run(resolve(base), api)
