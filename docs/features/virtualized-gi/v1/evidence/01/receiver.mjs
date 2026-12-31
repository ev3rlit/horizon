// Run at repository root with node --import tsx, writing to a fresh directory.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { build } from 'vite'
import { browserJob } from '../../../../rendering/precomputed-lighting/evidence/04/browser.mjs'

const [output, apis = 'webgpu,webgl2', ids = 'tower,basin', diagnostic = 'receiver'] =
  process.argv.slice(2)
assert(['receiver', 'split'].includes(diagnostic))
assert(output, 'Pass a new output directory')
const refs = JSON.parse(readFileSync(new URL('../receivers.json', import.meta.url)))
const root = resolve(output, 'web')
mkdirSync(root, { recursive: true })
await build({
  configFile: resolve('examples/rendering/spatial-scan/vite.config.ts'),
  logLevel: 'error',
  build: {
    emptyOutDir: false,
    outDir: root,
    rollupOptions: {
      input: join(import.meta.dirname, diagnostic + '-browser.mjs'),
      output: { entryFileNames: 'probe.js' },
    },
  },
})
writeFileSync(
  join(root, 'index.html'),
  '<!doctype html><link rel="icon" href="data:,"><script type="module" src="./probe.js"></script>',
  { flag: 'wx' },
)
const bundle = createHash('sha256')
  .update(readFileSync(join(root, 'probe.js')))
  .digest('hex')
for (const api of apis.split(','))
  for (const id of ids.split(',')) {
    assert(['webgpu', 'webgl2'].includes(api))
    const { frame } = refs.frames.find((r) => r.id === id)
    const rec = { id, api, size: frame.size, bundle, errors: [] }
    const file = resolve(output, api + '-' + id + '.json')
    await browserJob(root, file, rec, async (page, url) => {
      await page.goto(url + '?layers=1')
      const values = await page.evaluate(
        (args) => window.receive(...args),
        [id, api, diagnostic === 'split' ? 400 : 240],
      )
      assert.deepEqual([values.source, values.key, values.time], [frame.sourceKey, frame.viewKey, 7.68])
      if (diagnostic === 'split') {
        assert(
          values.stable && values.cells.length && values.groups.zero[0] + values.groups.positive[0] > 0,
        )
        Object.assign(rec, values)
        return
      }
      assert.equal(Object.keys(values.grids).length, 6)
      for (const grid of Object.values(values.grids)) assert.deepEqual(grid, rec.size)
      assert.equal(
        Object.values(values.decisions).reduce((x, y) => x + y, 0),
        240,
      )
      assert.equal(
        [...values.table.zero, ...values.table.positive].reduce((x, y) => x + y, 0),
        values.visible,
      )
      assert.equal(
        Object.values(values.dominant).reduce((x, y) => x + y, 0),
        values.table.positive[0] + values.table.positive[1],
      )
      Object.assign(rec, values)
    })
    writeFileSync(file, JSON.stringify(rec, null, 2) + '\n', { flag: 'wx' })
    if (diagnostic === 'split') console.log(api, id, rec.cells, rec.groups)
    else console.log(api, id, rec.admitted, rec.changes.at(-1).state, rec.high, rec.table)
  }
