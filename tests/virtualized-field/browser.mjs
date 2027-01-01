// node tests/virtualized-field/browser.mjs webgpu [--measure]
// node --import tsx tests/virtualized-field/browser.mjs offline
// --bundle verifies that the exact browser entry links without opening a device.
// node --import tsx tests/virtualized-field/browser.mjs webgpu --record checks only command submission.
import { fileURLToPath } from 'node:url'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { tsImport } from 'tsx/esm/api'
import { build } from 'esbuild'
import { platform, arch, release, cpus } from 'node:os'
import { getHeapStatistics } from 'node:v8'

const [api, ...args] = process.argv.slice(2)
if (
  !['webgpu', 'webgl2', 'offline'].includes(api) ||
  (api === 'offline' && args.length > 0) ||
  args.length > 1 ||
  args.some((x) => !['--measure', '--bundle', '--record'].includes(x))
)
  throw Error('Expected webgpu or webgl2, optionally --measure, --bundle, --record, or offline')
const entry = fileURLToPath(new URL('./browser.entry.mjs', import.meta.url))
const root = 'artifacts/virtualized-field/' + api + '-' + Date.now()
if (api === 'offline') {
  const { offlineFixture } = await import('./browser.entry.mjs')
  const { savePicture } = await import('../../packages/rendering/tools/images.ts')
  const save = (key, picture) =>
    savePicture(root + '/' + key + '.png', picture, ([r, g, b]) => [r / 255, g / 255, b / 255])
  const cuts = []
  function sample(phase) {
    const { used_heap_size: heap, external_memory: external } = getHeapStatistics()
    cuts.push({ phase, heap, external })
  }
  const runs = [offlineFixture(false, save, sample), offlineFixture(true, save, sample)]
  const report = JSON.stringify(
    {
      root,
      runs,
      node: process.version,
      platform: platform(),
      arch: arch(),
      cuts,
      processPeakRssBytes: process.resourceUsage().maxRSS * 1024,
    },
    null,
    2,
  )
  await writeFile(root + '/report.json', report + '\n')
  console.log(report)
} else if (args.includes('--record')) {
  const { renderProfile } = await import('./browser.entry.mjs')
  const { createRecordingDevice } = await import('../../packages/rendering/src/device/recording.ts')
  const { reports, ...summary } = await renderProfile(
    api,
    createRecordingDevice({ compute: api === 'webgpu' }),
  )
  console.log({ api, frames: reports.length, ...summary, hardware: false })
} else if (args.includes('--bundle')) {
  const bundle = await build({
    entryPoints: [entry],
    tsconfig: 'tsconfig.json',
    bundle: true,
    format: 'esm',
    platform: 'browser',
    target: 'es2023',
    write: false,
    logLevel: 'error',
  })
  console.log({ api, bytes: bundle.outputFiles[0].contents.length, deviceOpened: false })
} else {
  const { withGpuPage } = await tsImport('../../packages/rendering/tools/gpu-page.ts', import.meta.url)
  const { within } = await tsImport('../../packages/rendering/tools/gpu-guard.ts', import.meta.url)
  await withGpuPage(
    entry,
    async (page, { browser }) => {
      const action = args.includes('--measure') ? 'measure' : 'quality'
      if (action === 'measure') {
        const client = await page.context().newCDPSession(page)
        // After device completion and outside the clock. Read the actual heap
        // and backing stores of the whole page, not just the staging textures.
        await page.exposeFunction('fieldMemory', () => client.send('Runtime.getHeapUsage'))
      }
      const result = await within(api + ' ' + action, action === 'measure' ? 180000 : 90000, () =>
        page.evaluate(({ api, action }) => globalThis.virtualField[action](api), { api, action }),
      )
      const { images, reports, ...summary } = result
      const files = [
        'docs/features/virtualized-field/acceptance.cases.json',
        'tests/virtualized-field/browser.entry.mjs',
        'tests/virtualized-field/device-probe.mjs',
        'tests/virtualized-field/browser.mjs',
        'packages/rendering/src/representation/device.ts',
        'packages/rendering/src/representation/device-host.ts',
        'packages/rendering/src/representation/device-shaders.ts',
        'packages/rendering/src/representation/field.ts',
        'packages/rendering/src/offline/medium.ts',
        'packages/engine/src/field/transport.ts',
        'packages/engine/src/cinematic/data.ts',
        'packages/engine/src/observation/index.ts',
        'packages/rendering/src/representation/voxel.ts',
        'packages/engine/src/field/laws-coupling.ts',
      ]
      const command = (name, ...args) => {
        try {
          return execFileSync(name, args, { encoding: 'utf8' }).trim()
        } catch {
          return 'unavailable'
        }
      }
      const host = {
        api,
        action,
        chrome: browser.version(),
        os: platform(),
        arch: arch(),
        release: release(),
        cpu: cpus()[0].model,
        threads: cpus().length,
        power: platform() === 'darwin' ? command('pmset', '-g', 'batt').split('\n')[0] : 'unavailable',
        base: command('git', 'rev-parse', 'HEAD'),
        inputSha256: Object.fromEntries(
          await Promise.all(
            files.map(async (f) => [
              f,
              createHash('sha256')
                .update(await readFile(f))
                .digest('hex'),
            ]),
          ),
        ),
        at: new Date().toISOString(),
      }
      await mkdir(root, { recursive: true })
      for (const [key, uri] of Object.entries(images ?? {}))
        await writeFile(root + '/' + key + '.png', Buffer.from(uri.split(',')[1], 'base64'))
      await writeFile(
        root + '/report.json',
        JSON.stringify({ host, ...summary, reports }, null, 2) + '\n',
      )
      console.log(JSON.stringify({ root, host, ...summary }, null, 2))
    },
    {
      tsconfig: 'tsconfig.json',
      gpu: 'metal',
      viewport: { width: 1280, height: 720 },
      args: ['--enable-precise-memory-info'],
    },
  )
}
