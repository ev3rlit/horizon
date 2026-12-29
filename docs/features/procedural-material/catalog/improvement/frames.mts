import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { resolve, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { withGpuPage } from '../../../../../packages/rendering/tools/gpu-page'
const here = fileURLToPath(new URL('./', import.meta.url))
const [variant = 'after', selection = 'legacy,oak,wear,pane,bottle,skin', flag, apis = 'webgpu,webgl2'] =
  process.argv.slice(2)
assert.ok(['before', 'after'].includes(variant))
const short = flag === '--probe'
const root = resolve('artifacts/catalog/04')
const resolveDir = variant === 'before' ? join(root, 'baseline/work') : process.cwd()
const output = short ? join(root, 'smoke', variant) : join(here, 'timing', variant)
const contents = readFileSync(join(here, 'stage.mjs'), 'utf8')
mkdirSync(output, { recursive: true })
const command = (name: string, ...args: string[]) => {
  try {
    return execFileSync(name, args, { encoding: 'utf8' }).trim()
  } catch {
    return null
  }
}
const source = createHash('sha256').update(contents).digest('hex')
const session = {
  os: command('sw_vers', '-productVersion'),
  build: command('sw_vers', '-buildVersion'),
  chip: command('sysctl', '-n', 'machdep.cpu.brand_string'),
  power: command('pmset', '-g', 'batt')?.split('\n')[0],
  node: process.version,
  script: source,
  variant,
}
for (const work of selection.split(','))
  assert.ok(['legacy', 'oak', 'wear', 'pane', 'bottle', 'skin'].includes(work))
let buildHash = ''
const fingerprint: import('esbuild').Plugin = {
  name: 'implementation-digest',
  setup(build) {
    build.onEnd((result) => {
      if (result.outputFiles)
        buildHash = createHash('sha256').update(result.outputFiles[0].contents).digest('hex')
    })
  },
}
await withGpuPage(
  { resolveDir, contents },
  async (page, { browser }) => {
    const client = await browser.newBrowserCDPSession()
    const system = await client.send('SystemInfo.getInfo')
    const { driverVersion, driverVendor, deviceString } = system.gpu.devices[0]
    assert.ok(buildHash)
    const env = {
      ...session,
      buildHash,
      chrome: browser.version(),
      driverVersion,
      driverVendor,
      deviceString,
      gl: system.gpu.auxAttributes?.glRenderer,
    }
    await client.detach()
    for (const backend of apis.split(',')) {
      assert.ok(['webgpu', 'webgl2'].includes(backend))
      for (const work of selection.split(',')) {
        for (let i = 1; i <= (short ? 1 : 3); i++) {
          const target = join(output, [work, backend, i].join('-') + '.json')
          if (!short && existsSync(target)) {
            const saved = JSON.parse(readFileSync(target, 'utf8'))
            assert.deepEqual(saved.env, env)
            assert.equal(saved.frames.length, 600)
            continue
          }
          console.log(variant, backend, work, i)
          const data = await page.evaluate((settings) => (globalThis as any).benchmark(settings), {
            backend,
            work,
            short,
          })
          assert.equal(data.frames.length, short ? 48 : 600)
          assert.equal(data.edits.length, short ? 2 : 30)
          if (work === 'wear') assert.ok(data.frames.some((f: any) => f.evicted > 0))
          assert.ok(data.info.atlasBytes <= 64 * 1024 * 1024)
          const p95 = (a: number[]) => a.sort((a, b) => a - b)[Math.ceil(0.95 * a.length) - 1]
          const valid = data.frames.filter(
            (f: any) => f.missing === undefined && Number.isFinite(f.gpu) && f.gpu >= 0,
          )
          const result = {
            frame: p95(data.frames.map((x: any) => x.interval)),
            gpu: valid.length >= data.frames.length * 0.95 ? p95(valid.map((x: any) => x.gpu)) : null,
            valid: valid.length,
            cpu: p95(data.frames.map((x: any) => x.cpu)),
            tick: p95(data.edits.map((x: any) => x.tick)),
          }
          console.log(JSON.stringify(result))
          writeFileSync(target, JSON.stringify({ ...data, env, result }) + '\n')
        }
      }
    }
  },
  {
    gpu: 'profile',
    plugins: [fingerprint],
    viewport: { width: 1920, height: 1080 },
    tsconfig: join(resolveDir, 'tsconfig.json'),
  },
)
