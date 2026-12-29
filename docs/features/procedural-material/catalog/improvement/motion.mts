import { withGpuPage } from '../../../../../packages/rendering/tools/gpu-page'
import { fileURLToPath } from 'node:url'
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { join, resolve } from 'node:path'
import assert from 'node:assert/strict'
const here = fileURLToPath(new URL('./', import.meta.url))
const [variant = 'after', flag = '--full', selection = 'legacy,oak,wear', profiles = 'webgpu,webgl2'] =
  process.argv.slice(2)
const root = resolve('artifacts/catalog/04')
const short = flag === '--probe'
assert.ok(['before', 'after'].includes(variant))
const resolveDir = variant === 'after' ? process.cwd() : join(root, 'baseline/work')
const stage = readFileSync(join(here, 'stage.mjs'), 'utf8')
const marker = 'const extras = atlas ? [atlas.feature] : []'
assert.ok(stage.includes(marker))
const contents =
  stage.replace(marker, marker + '; extras.push(probeFeature)') +
  '\n' +
  readFileSync(join(here, 'motion-client.mjs'), 'utf8')
const script = createHash('sha256').update(contents).digest('hex')
const path = short ? join(root, 'motion', variant) : join(here, 'motion', variant)
mkdirSync(path, { recursive: true })
await withGpuPage(
  { resolveDir, contents },
  async (page, { browser }) => {
    for (const backend of profiles.split(',')) {
      assert.ok(['webgpu', 'webgl2'].includes(backend))
      for (const work of selection.split(',')) {
        assert.ok(['legacy', 'oak', 'wear'].includes(work))
        const filename = join(path, work + '-' + backend + '.json')
        if (!short && existsSync(filename)) {
          const prior = JSON.parse(readFileSync(filename, 'utf8'))
          assert.equal(prior.frames.length, 240)
          assert.equal(prior.script, script)
          continue
        }
        console.log(variant, backend, work)
        const samples = await page.evaluate((params) => (globalThis as any).motion(params), {
          backend,
          work,
          short,
        })
        assert.equal(samples.frames.length, short ? 6 : 240)
        for (const frame of samples.frames) {
          const valid = frame.native.filter(Number.isFinite)
          assert.ok(valid.length > 10)
          assert.ok(new Set(valid).size > 5)
          assert.deepEqual(frame.native.map(Number.isFinite), frame.reference.map(Number.isFinite))
        }
        writeFileSync(
          filename,
          JSON.stringify({ script, variant, chrome: browser.version(), ...samples }) + '\n',
        )
      }
    }
  },
  {
    gpu: 'profile',
    viewport: { width: 1920, height: 1080 },
    tsconfig: join(resolveDir, 'tsconfig.json'),
  },
)
