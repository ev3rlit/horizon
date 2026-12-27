// Inspect browser bundles in memory. No server, GPU, or new game is needed.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { build } from 'esbuild'
import { build as vite } from 'vite'
import { attempt } from 'everlight-engine/result'
import { createRecordingDevice } from '@everlight/rendering/device'
import { createRenderer } from '@everlight/rendering/host'
import { attempt as sourceAttempt } from '../../../../packages/engine/src/result.ts'
import { buildStandalone } from '../../../../scripts/standalone-game.mjs'

const entry = 'examples/rendering/execution/valley.ts'
const tsconfig = 'examples/rendering/tsconfig.json'
const options = {
  entryPoints: [entry],
  target: 'es2023',
  format: 'esm',
  platform: 'browser',
  write: false,
  bundle: true,
  metafile: true,
  logLevel: 'silent',
}

function copies(files) {
  return files
    .map((id) => id.replace(process.cwd() + '/', ''))
    .filter((id) => /(?:dist\/core|packages\/engine\/src)\/(?:result|execution\/plan)\.[jt]s$/.test(id))
    .sort()
}

await assert.rejects(
  buildStandalone({ game: resolve('examples/terrain-driving'), title: 'TerrainDriving' }),
  /matching standalone title/,
)
await assert.rejects(build({ ...options, tsconfig: 'tsconfig.json' }), (error) => {
  const errors = [...new Set(error.errors.map((e) => e.text))].sort()
  console.log(JSON.stringify({ folder: 'rejected', errors }))
  return (
    errors.length === 4 &&
    errors.every((message) => message.startsWith('Could not resolve "@everlight/rendering'))
  )
})

const paths = JSON.parse(readFileSync(tsconfig, 'utf8')).compilerOptions.paths
const aliases = Object.entries(paths).map(([id, [file]]) => ({
  find: new RegExp('^' + id + '$'),
  replacement: resolve('examples/rendering', file),
}))
for (const alias of [[], aliases]) {
  const result = await vite({
    configFile: false,
    logLevel: 'silent',
    resolve: { alias },
    build: { write: false, target: 'es2023', lib: { entry: resolve(entry), formats: ['es'] } },
  })
  const chunks = [result]
    .flat()
    .flatMap((item) => item.output)
    .filter((m) => m.type === 'chunk')
  const imports = chunks.flatMap((c) => c.imports)
  const ids = copies(chunks.flatMap((c) => c.moduleIds))
  assert.deepEqual(imports, [])
  assert.equal(ids.length, 4)
  console.log(JSON.stringify({ viteAliases: alias.length, ids, imports }))
}

// Compare to one possible source-only mapping. Do not install or change any package.
const entries = JSON.parse(readFileSync('package.json', 'utf8')).exports
const alias = Object.fromEntries(
  ['worlds', 'composition', 'execution', 'result', 'operation', 'field', 'signals', 'units'].map(
    (id) => [
      'everlight-engine/' + id,
      resolve(
        entries['./' + id].import.replace('./dist/core', 'packages/engine/src').replace(/\.js$/, '.ts'),
      ),
    ],
  ),
)
for (const rule of [{}, { alias }]) {
  const es = await build({ ...options, tsconfig, ...rule })
  const files = Object.keys(es.metafile.inputs)
  const dist = files.filter((id) => id.startsWith('dist/core/')).length
  const ids = copies(files)
  assert.equal(ids.length, rule.alias ? 2 : 4)
  assert.equal(dist > 0, !rule.alias)
  console.log(JSON.stringify({ esbuildAliases: Object.keys(rule.alias ?? {}).length, ids, dist }))
}

const device = createRecordingDevice()
const invalid = () => createRenderer({ device, uploadBudget: 0 })
const fault = (run) => {
  const result = run(invalid)
  assert(!result.ok)
  const { code, phase, path } = result.error
  return [code, phase, path]
}
const separate = fault(attempt),
  same = fault(sourceAttempt)
console.log(JSON.stringify({ separate, same }))
assert.deepEqual(separate, ['engine.failed', 'runtime', []])
assert.deepEqual(same, ['render.outOfRange', 'validation', ['uploadBudget']])
assert.deepEqual(device.live, [])
