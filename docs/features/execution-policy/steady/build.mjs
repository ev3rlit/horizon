// Build once, then execute byte-identical entry points under Node and Bun.
import assert from 'node:assert/strict'
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { build } from 'esbuild'
import { root, read, write, sha } from '../04/build.mjs'
const here = import.meta.dirname
const work = join(root, 'dist/policy-steady')
const inputs = read(join(here, '../bun/build.json'))
const cwd =
  process.argv[2] ?? readFileSync(join(root, 'dist/policy-05/accept/dist/policy-03/directory'), 'utf8')
const app = join(cwd, 'fixture/steady')
mkdirSync(work, { recursive: true })
write(join(work, 'tsconfig.json'), { compilerOptions: { target: 'es2023' } }, 'w')
const entries = ['main', 'worker']
const options = {
  bundle: true,
  platform: 'node',
  target: 'es2023',
  format: 'esm',
  metafile: true,
  define: { WEB: 'false' },
  mainFields: ['module', 'main'],
  outExtension: { '.js': '.mjs' },
  tsconfigRaw: {},
  logOverride: { 'duplicate-object-key': 'silent' },
}
const fixture = await build({
  ...options,
  absWorkingDir: root,
  entryPoints: { main: join(here, 'main.mjs'), worker: join(here, '../bun/worker.mjs') },
  plugins: [
    {
      name: 'common-observer',
      setup(api) {
        api.onResolve({ filter: /^\.\/trace\.mjs$/ }, () => ({
          path: join(here, '../bun/observer.mjs'),
        }))
      },
    },
  ],
  outdir: app,
  external: ['everlight-engine', 'everlight-engine/*', 'platform', 'zod'],
})
const compiled = await build({
  ...options,
  absWorkingDir: cwd,
  entryPoints: entries.map((n) => join(app, n + '.mjs')),
  outdir: work,
  alias: { platform: 'everlight-engine/cpu/node' },
  banner: {
    js: "import {createRequire} from 'node:module';const require=createRequire(import.meta.url)",
  },
})
const sources = {},
  dependencies = {}
for (const file of Object.keys(fixture.metafile.inputs).sort()) {
  assert(!file.includes('packages/engine/src'), file)
  sources[file] = sha(join(root, file))
  if (!file.startsWith('docs/features/execution-policy/steady/'))
    assert.equal(sources[file], inputs.sources[file], file)
}
for (const file of Object.keys(compiled.metafile.inputs).sort()) {
  if (file.startsWith('fixture/steady/')) continue
  assert(file.startsWith('node_modules/'), file)
  assert.equal(sha(join(cwd, file)), inputs.dependencies[file], file)
  dependencies[file] = inputs.dependencies[file]
}
assert(dependencies['node_modules/everlight-engine/dist/core/cpu/node.js'])
assert(dependencies['node_modules/everlight-engine/dist/core/execution/policy-host.js'])
// Preserve the original source-path comment for byte-identical worker output.
const worker = join(work, 'worker.mjs')
writeFileSync(
  worker,
  readFileSync(worker, 'utf8').replace('// fixture/steady/worker.mjs', '// fixture/bun/worker.mjs'),
)
const bundles = Object.fromEntries(entries.map((n) => [n, sha(join(work, n + '.mjs'))]))
assert.equal(bundles.worker, inputs.bundles.worker)
write(join(work, 'build.json'), { archive: inputs.archive, sources, dependencies, bundles }, 'w')
console.log(Object.keys(dependencies).length, bundles)
