// Round 3 only. Run one API and seed at a time, reusing one output root.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { renameSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { withGpuPage } from '../../packages/rendering/tools/gpu-page'
import { acquireLock, within, type Api } from './measure-evidence'
import { p2Statistics, type openP2Reader, type P2Frame } from './p2-reader'
import { p2Size } from './p2-scene'
import { reserveP2 } from './p2-trials'
import { checkGpuProcesses } from './verify-processes'

type Inputs = Awaited<ReturnType<typeof openP2Reader>>['inputs']
type Stats = ReturnType<typeof p2Statistics>
const git = (...args: string[]) => execFileSync('git', args, { encoding: 'utf8' }).trim()

async function measure(base: string, api: Api, seed: 42 | 43) {
  const build = git('rev-parse', 'HEAD')
  if (
    git(
      'status',
      '--porcelain',
      '--',
      'packages',
      'examples/procedural-modeling',
      'examples/rendering',
      'tsconfig.json',
      'package*.json',
    )
  )
    throw Error('Commit the measured build before starting the four trials')
  const root = resolve(base, 'p2')
  const { dir, previous } = reserveP2(root, { api, seed, build })
  const report = {
    api,
    seed,
    build,
    size: p2Size,
    stage: 'B03',
    budget: 'high',
    stamp: new Date().toISOString(),
    remaining: 3 - previous.length,
    browser: '',
    adapter: '',
    status: 'running',
    step: 'lock',
    error: '',
    inputs: [] as Inputs,
    frames: [] as (P2Frame & { image: string; sha256: string })[],
    stats: null as Stats | null,
    overall: null as Stats | null,
  }
  function save(step: string) {
    report.step = step
    writeFileSync(join(dir, 'pending.json'), JSON.stringify(report, null, 2) + '\n')
    renameSync(join(dir, 'pending.json'), join(dir, 'report.json'))
  }
  let unlock: (() => void) | undefined
  save('lock')
  try {
    unlock = acquireLock(join(tmpdir(), 'everlight-execution-gpu.lock'), {
      api,
      seed,
      dir,
      pid: process.pid,
      stage: 'B03',
    })
    save('processes')
    checkGpuProcesses()
    save('browser')
    await withGpuPage(
      fileURLToPath(new URL('./p2-page.ts', import.meta.url)),
      async (page, { browser }) => {
        report.browser = browser.version()
        save('device')
        report.adapter = await within('device', 25000, () =>
          page.evaluate<string>('globalThis.openP2(' + JSON.stringify(api) + ')'),
        )
        if (!report.adapter || /swiftshader|llvmpipe|software/i.test(report.adapter))
          throw Error('Hardware adapter required')
        save('setup')
        report.inputs = await within('setup', 55000, () =>
          page.evaluate<Inputs>('globalThis.startP2(' + seed + ')'),
        )
        for (const pose of [0, 1] as const) {
          save('pose ' + pose)
          await within(report.step, 15000, async () => {
            const frame = await page.evaluate<P2Frame>('globalThis.drawP2(' + pose + ')')
            if (
              frame.pose !== pose ||
              frame.frame !== pose ||
              frame.seed !== seed ||
              frame.revision !== report.inputs[pose].revision
            )
              throw Error('Stale B03 frame')
            const image = 'pose-' + pose + '.png'
            const png = await page.screenshot({ timeout: 15000 })
            writeFileSync(join(dir, image), png)
            report.frames.push({
              ...frame,
              image,
              sha256: createHash('sha256').update(png).digest('hex'),
            })
          })
        }
        save('release')
        await within('release', 15000, () => page.evaluate('globalThis.closeP2()'))
      },
      { viewport: { width: p2Size[0], height: p2Size[1] } },
    )
    save('samples')
    report.stats = p2Statistics([report])
    if (previous.length === 3) report.overall = p2Statistics([...previous, report])
    if (report.stats.failed.length) throw Error('Sample mismatches: ' + report.stats.failed.length)
    report.status = 'complete'
    save('complete')
    console.log(dir, report.stats, report.overall, report.remaining + ' attempts left')
  } catch (error) {
    report.status = 'failed'
    report.error = String(error)
    save(report.step)
    throw error
  } finally {
    unlock?.()
  }
}

const [base, api, seed] = process.argv.slice(2)
if (
  !base ||
  (api !== 'webgl2' && api !== 'webgpu') ||
  (seed !== '42' && seed !== '43') ||
  process.argv.length !== 5
)
  throw Error('p2-measure.ts <output> webgl2|webgpu 42|43')
await measure(base, api, seed === '42' ? 42 : 43)
