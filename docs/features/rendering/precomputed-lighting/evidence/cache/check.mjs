// Run from the repository root. Draw evidence with the product modules and a
// diagnostic-only receiver switch. Timing in this run is not a throughput test.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { build } from 'vite'
import { browserJob } from '../04/browser.mjs'

// Recheck captured controls without starting another GPU job. A blocked run
// is useful evidence, but an unchanged pair cannot prove a contribution.
function verify(rec, path) {
  assert.equal(rec.control.changed, 0)
  assert.equal(
    Object.values(rec.reasons).reduce((a, b) => a + b, 0),
    rec.count,
  )
  assert(['linear', 'display'].includes(rec.mode))
  if (
    !rec.bound ||
    !rec.cells ||
    !rec.display.changed ||
    (rec.mode === 'linear' && (!rec.indirect.changed || rec.emission.changed))
  ) {
    console.error('Cache contribution not verified', path)
    process.exitCode = 1
  }
}

if (process.argv[2] === '--verify') {
  assert(process.argv.length > 3)
  for (const file of process.argv.slice(3)) {
    const rec = JSON.parse(readFileSync(file))
    assert.deepEqual(rec.errors, [])
    verify(rec, file)
  }
  process.exit(process.exitCode ?? 0)
}

const [out, apis = 'webgpu,webgl2', mode = 'display', frames = '240', ids = 'tower,basin'] =
  process.argv.slice(2)
assert(out && ['display', 'linear'].includes(mode))
const count = Number(frames)
assert(Number.isInteger(count) && count >= 1 && count <= 720)
const pins = JSON.parse(readFileSync(new URL('../../fixtures/02/observations.json', import.meta.url)))
const outDir = resolve(out, 'web')
mkdirSync(outDir, { recursive: true })
const needle = 'const values = inputs(cells, job, cfg.spacing)'
let applied = false
await build({
  logLevel: 'error',
  configFile: resolve('examples/rendering/spatial-scan/vite.config.ts'),
  plugins: [
    {
      name: 'receiver-control',
      transform(src, id) {
        if (!id.endsWith('/rendering/src/lighting/host.ts')) return
        assert.equal(src.split(needle).length, 2)
        applied = true
        return src.replace(
          needle,
          'const values = inputs(globalThis.withholdCells ? [] : cells, job, cfg.spacing)',
        )
      },
    },
  ],
  build: {
    outDir,
    emptyOutDir: false,
    rollupOptions: {
      input: join(import.meta.dirname, 'inspect.mjs'),
      output: { entryFileNames: 'inspect.js' },
    },
  },
})
assert(applied)
writeFileSync(
  join(outDir, 'index.html'),
  '<!doctype html><link rel="icon" href="data:,"><script type="module" src="./inspect.js"></script>',
)
const hash = createHash('sha256')
  .update(readFileSync(join(outDir, 'inspect.js')))
  .digest('hex')
for (const api of apis.split(','))
  for (const id of ids.split(',')) {
    assert(['webgpu', 'webgl2'].includes(api))
    const pin = pins.views.find((v) => v.id === id)
    assert(pin)
    const path = resolve(out, [mode, api, id].join('-') + '.json')
    const rec = { id, api, mode, size: pin.size, hash, errors: [] }
    await browserJob(outDir, path, rec, async (page, url) => {
      await page.goto(url + (mode === 'linear' ? '?layers=1' : ''))
      const result = await page.evaluate(
        (args) => window.inspectCells(...args),
        [id, api, count, mode === 'linear'],
      )
      assert.deepEqual([result.source, result.key], [pin.source[0], pin.stillView[0]])
      assert.equal(result.count, count)
      Object.assign(rec, result)
    })
    writeFileSync(path, JSON.stringify(rec, null, 2) + '\n', { flag: 'wx' })
    console.log(api, id, mode, rec.first, rec.cells, rec.display, rec.coverage, rec.indirect)
    verify(rec, path)
  }
