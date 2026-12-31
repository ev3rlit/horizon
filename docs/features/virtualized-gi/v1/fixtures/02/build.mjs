// Rebuild only the two B diagnostics in memory. Keep 01's device receipts intact.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { build } from 'vite'

const read = (name) => JSON.parse(readFileSync(new URL(name, import.meta.url)))
const index = JSON.parse(readFileSync(process.argv[2]))
const modules = {
  'everlight-engine/observation': ['pin', 'match'],
  '@everlight/rendering/representation': [
    'compile',
    'plan',
    'open',
    'stream',
    'augment',
    'replace',
    'query',
    'selected',
    'createBufferResidency',
    'published',
    'instancePage',
    'instanceBuffer',
  ],
  '@everlight/rendering/lighting': [
    'progressive',
    'projector',
    'readConfidence',
    'memoryBudget',
    'impact',
    'cache',
  ],
}
for (const [path, values] of Object.entries(modules)) {
  const available = index.modules.find((m) => m.path === path)?.values
  for (const name of values) assert(available?.includes(name), path + '#' + name)
}
const report = { schema: index.schemaVersion, index: index.hash, modules, bundles: {} }
for (const mode of ['receiver', 'split']) {
  const source = resolve(import.meta.dirname, '../../evidence/01')
  const result = await build({
    configFile: resolve('examples/rendering/spatial-scan/vite.config.ts'),
    logLevel: 'error',
    build: {
      write: false,
      rollupOptions: {
        input: resolve(source, mode + '-browser.mjs'),
        output: { entryFileNames: 'probe.js' },
      },
    },
  })
  const bytes = result.output.find((x) => x.fileName === 'probe.js').code
  const current = createHash('sha256').update(bytes).digest('hex')
  const recorded = read('../../evidence/01/' + mode + '/webgpu-tower.json').bundle
  report.bundles[mode] = { recorded, current, same: current === recorded }
}
console.log(JSON.stringify(report, null, 2))
if (!process.argv.includes('--report')) assert.deepEqual(report, read('build.json'))
