import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync, copyFileSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { build } from 'esbuild'
import assert from 'node:assert/strict'
const dir = readFileSync('dist/policy-03/directory', 'utf8')
const here = import.meta.dirname
const surface = readFileSync(join(here, '../02/surface.mts'), 'utf8')
const imports = `import {z} from 'zod'
import { runtime, runtime as current } from 'everlight-engine'
import * as cpu from 'everlight-engine/cpu'
import * as execution from 'everlight-engine/execution'
import * as node from 'everlight-engine/cpu/node'
import * as web from 'everlight-engine/cpu/web'
import type {CpuHandlers} from 'everlight-engine/cpu/worker'
import type {CpuPool} from 'everlight-engine/cpu'
import type * as work from 'everlight-engine/execution'
import type {Job, PolicyHost} from 'everlight-engine/execution'
import type {Result} from 'everlight-engine/result'
type Binding=cpu.AlgorithmBinding
type Project=current.Project\n`
const examples = surface.slice(surface.indexOf('export async function consumer'))
assert.equal(examples.match(/@ts-expect-error/g).length, 9)
writeFileSync(join(dir, 'consumer.mts'), imports + examples)
execFileSync(
  resolve('node_modules/.bin/tsc'),
  [
    '--strict',
    '--skipLibCheck',
    '--module',
    'nodenext',
    '--target',
    'es2023',
    '--noEmit',
    'consumer.mts',
  ],
  { cwd: dir, stdio: 'inherit' },
)
console.log('installed API types and 9 negative cases passed')
copyFileSync('tests/fixtures/execution/series.ts', join(dir, 'series.ts'))
// Bundle just the app's pure terrain implementation. Resolve all engine
// imports in a second build rooted at the newly installed consumer.
await build({
  entryPoints: ['packages/rendering/src/features/field/execution.ts'],
  bundle: true,
  format: 'esm',
  external: ['everlight-engine', 'everlight-engine/*'],
  logLevel: 'error',
  outfile: join(dir, 'terrain.mjs'),
})
for (const name of ['client', 'worker'])
  copyFileSync(join(here, name + '.mjs'), join(dir, name + '.mjs'))
for (const kind of ['node', 'web']) {
  const web = kind === 'web'
  const result = await build({
    absWorkingDir: dir,
    entryPoints: ['client.mjs', 'worker.mjs'],
    outdir: join(dir, kind),
    outExtension: { '.js': '.mjs' },
    bundle: true,
    format: 'esm',
    platform: web ? 'browser' : 'node',
    target: 'es2023',
    metafile: true,
    mainFields: ['module', 'main'],
    alias: { platform: 'everlight-engine/cpu/' + kind },
    define: { WEB: String(web) },
    banner: web
      ? {}
      : { js: "import {createRequire} from 'node:module';const require=createRequire(import.meta.url)" },
  })
  const inputs = Object.keys(result.metafile.inputs)
  assert(
    inputs.some((x) => x.includes('node_modules/everlight-engine/dist/core/execution/policy-host.js')),
  )
  assert(!inputs.some((x) => x.includes('packages/engine/src')))
  if (web) assert(!inputs.some((x) => x.includes('/cpu/node.js')))
  console.log(kind, 'installed modules', inputs.length)
}
