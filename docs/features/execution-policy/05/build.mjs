// Resolve all engine entry points from the freshly installed consumer.
import { build } from 'esbuild'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { hash, root, sha, write } from '../04/build.mjs'

const here = import.meta.dirname
const work = join(root, 'dist/policy-05')
const cwd = readFileSync(join(work, 'accept/dist/policy-03/directory'), 'utf8')
const archive = sha(join(work, 'package/artifacts/everlight-engine-0.2.0.tgz'))
const sources = {},
  dependencies = {},
  hosts = {}
const record = (file) => {
  sources[relative(root, file)] = sha(file)
}
for (const path of ['package.json', 'package-lock.json', 'tsconfig.json', 'tsconfig.core.json'])
  record(join(root, path))
for (const file of [
  'build.mjs',
  'run.mjs',
  '../02/matrix.json',
  '../02/plan.mjs',
  '../04/build.mjs',
  '../04/report.mjs',
])
  record(join(here, file))
for (const host of ['node', 'chrome']) {
  const web = host === 'chrome'
  const app = join(cwd, 'fixture', host)
  const outdir = join(work, 'F1', host)
  const options = {
    bundle: true,
    platform: web ? 'browser' : 'node',
    target: 'es2023',
    format: 'esm',
    metafile: true,
    define: { WEB: String(web) },
    mainFields: ['module', 'main'],
    outExtension: { '.js': '.mjs' },
    logOverride: { 'duplicate-object-key': 'silent' },
    tsconfigRaw: {},
  }
  const fixture = await build({
    ...options,
    absWorkingDir: root,
    entryPoints: {
      main: join(here, '../04/main.mjs'),
      worker: join(here, '../04/worker.mjs'),
      restore: join(here, 'restore.mjs'),
    },
    outdir: app,
    external: ['everlight-engine', 'everlight-engine/*', 'platform', 'zod'],
  })
  for (const name of Object.keys(fixture.metafile.inputs).sort()) {
    assert(!name.includes('packages/engine/src'), name)
    record(join(root, name))
  }
  const entries = ['main', 'worker', 'restore']
  const result = await build({
    ...options,
    absWorkingDir: cwd,
    entryPoints: entries.map((n) => join(app, n + '.mjs')),
    outdir,
    alias: { platform: 'everlight-engine/cpu/' + (web ? 'web' : 'node') },
    banner: web
      ? {}
      : { js: "import {createRequire} from 'node:module';const require=createRequire(import.meta.url)" },
  })
  const inputs = Object.keys(result.metafile.inputs).sort()
  assert(inputs.includes('node_modules/everlight-engine/dist/core/execution/policy-host.js'))
  assert(inputs.includes('node_modules/everlight-engine/dist/core/cpu/cleanup.js'))
  for (const file of inputs) {
    assert(file.startsWith('fixture/') || file.startsWith('node_modules/'), file)
    assert(!file.includes('packages/engine/src') && !(web && file.includes('/cpu/node.js')), file)
    if (file.startsWith('node_modules/')) dependencies[file] = sha(join(cwd, file))
  }
  hosts[host] = Object.fromEntries(entries.map((n) => [n, sha(join(outdir, n + '.mjs'))]))
}
write(
  join(work, 'F1/build.json'),
  {
    version: 'F1',
    archive,
    sources,
    dependencies,
    hosts,
    source: hash(JSON.stringify(sources)),
    compiled: hash(JSON.stringify(dependencies)),
  },
  'w',
)
console.log(archive, Object.keys(sources).length, Object.keys(dependencies).length)
