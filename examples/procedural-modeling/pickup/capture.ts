// Functional shots, separate from the input-to-display timing run.
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs'
import { resolve, join, basename } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createHash } from 'node:crypto'
import { withGpuPage } from '../../../packages/rendering/tools/gpu-page'
import { within } from '../../../packages/rendering/tools/gpu-guard'
import { checkGpuProcesses } from '../verify-processes'
import { comparisonShots } from './comparisons'
import { build } from 'esbuild'
const here = fileURLToPath(new URL('.', import.meta.url))
const [mode, folder, ...jobs] = process.argv.slice(2)
if (!folder || !['--prepare', 'webgl2', 'webgpu'].includes(mode))
  throw Error('Expected --prepare|webgl2|webgpu path [shots]')
const root = resolve(folder)
const bundle = join(root, 'review.js')
const hash = (v: Uint8Array) => createHash('sha256').update(v).digest('hex')
if (mode === '--prepare') {
  // Earlier shaping milestones can be reviewed with the same fixed host and
  // device instrumentation, without checking out or editing their sources.
  const original = jobs[0]
  if (original && !/^[0-9a-f]{7,40}$/.test(original)) throw Error('Expected a local commit')
  const model = original
    ? execFileSync('git', ['rev-parse', '--verify', original + '^{commit}'], { encoding: 'utf8' }).trim()
    : undefined
  const result = await build({
    plugins: model
      ? [
          {
            name: 'model-snapshot',
            setup(build) {
              build.onLoad({ filter: /\/pickup\/[^/]+\.ts$/ }, ({ path }) => {
                const file = basename(path)
                if (['viewport.ts', 'studio.ts'].includes(file)) return
                const contents = execFileSync(
                  'git',
                  ['show', model + ':examples/procedural-modeling/pickup/' + file],
                  { encoding: 'utf8' },
                )
                return { contents, loader: 'ts' }
              })
            },
          },
        ]
      : [],
    entryPoints: [join(here, 'review.ts')],
    bundle: true,
    format: 'esm',
    target: 'es2023',
    write: false,
    metafile: true,
  })
  const inputs = Object.keys(result.metafile.inputs)
  if (!model) {
    const legacy = inputs.filter((p) =>
      /\/pickup\/(truck|assembly|forming|running-gear|tyre-operation|body|cab|closures|corners|face|fittings|panels|structure|tail)\.ts$/.test(
        p,
      ),
    )
    if (legacy.length || !inputs.some((p) => p.endsWith('/pickup/talus.model.json')))
      throw Error('Unexpected vehicle dependencies: ' + JSON.stringify(legacy))
  }
  const code = result.outputFiles[0].contents
  mkdirSync(root)
  writeFileSync(bundle, code)
  writeFileSync(
    join(root, 'build.json'),
    JSON.stringify(
      {
        head: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
        model,
        pickupInputs: inputs.filter((p) => p.includes('/pickup/')),
        sha256: hash(code),
        changes: execFileSync('git', ['status', '--short'], { encoding: 'utf8' }),
      },
      null,
      2,
    ),
  )
} else {
  const shots = jobs.length
    ? jobs.flatMap((job) => (job === '--controls' ? comparisonShots : [job]))
    : ['front', 'rear', 'side', 'head', 'tail', 'box', 'rear-paint']
  if (shots.some((s) => !/^\w+(-\w+){0,2}$/.test(s)) || new Set(shots).size !== shots.length)
    throw Error('Invalid shot list')
  const dir = join(root, mode)
  const info = JSON.parse(readFileSync(join(root, 'build.json'), 'utf8'))
  if (hash(readFileSync(bundle)) !== info.sha256) throw Error('Changed bundle')
  mkdirSync(dir)
  const report = {
    info,
    api: mode,
    phase: 'reserved',
    adapter: '',
    browser: '',
    env: '',
    frames: [] as unknown[],
    resources: null as unknown,
  }
  function save(phase: string) {
    report.phase = phase
    writeFileSync(join(dir, 'report.json'), JSON.stringify(report, null, 2))
    console.log(phase)
  }
  save('lock')
  checkGpuProcesses()
  await withGpuPage(
    bundle,
    async (page, { browser }) => {
      const call = <T>(name: string, ms: number, arg?: unknown) =>
        within(name, ms, () =>
          page.evaluate<T>('globalThis.review.' + name + '(' + JSON.stringify(arg ?? null) + ')'),
        )
      report.browser = browser.version()
      await page.route('**/lighting/studio.rgba16f.gz', (r) =>
        r.fulfill({
          path: join(here, '../rally/lighting/studio.rgba16f.gz'),
          contentType: 'application/octet-stream',
        }),
      )
      save('probe')
      report.adapter = await call<string>('probe', 25000, mode)
      save('open')
      report.env = await call<string>('open', 55000)
      for (const name of shots) {
        save(name)
        const data = await call('cut', 15000, name)
        const samples = []
        for (let k = 0; k < 32; k++) samples.push(await call<number>('render', 15000, k === 0))
        const png = await within('screen', 15000, () =>
          page.screenshot({ path: join(dir, name + '.png') }),
        )
        report.frames.push({ data, samples, sha256: hash(png) })
      }
      save('close')
      const memory = await call<{ handles: number; live: Record<string, number> }>('close', 15000)
      report.resources = memory
      if (memory.handles || Object.values(memory.live).some((v) => v !== 0))
        throw Error('Unreleased allocations')
    },
    { viewport: { width: 1440, height: 810 } },
  )
  save('complete')
}
