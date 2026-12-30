// Build outside the collection window. The A/B entrypoints must reproduce 04
// byte for byte. The A/A adapter touches only the measurement harness.
import assert from 'node:assert/strict'
import { build as bundle } from 'esbuild'
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { execFileSync } from 'node:child_process'
import { archive, here, root, work, baseline, read, hash, build, tasks } from './study.mjs'
import { inputId } from '../identity.mjs'
import { readCondition } from '../verify.mjs'

const prior = join(root, 'dist/multicore-03/baseline')
const index = join(here, 'bundles.json')
assert(!existsSync(join(work, '../active.lock')))
assert.equal(inputId(root), build.tree)
assert.equal(hash(join(root, 'package-lock.json')), baseline.lockfile.sha256)
execFileSync(process.execPath, [join(archive, 'build.mjs'), '--verify'], { stdio: 'inherit' })
function aaSource(path, family) {
  let src = readFileSync(path, 'utf8')
  function patch(before, after, n = 1) {
    assert.equal(src.split(before).length - 1, n, before)
    src = src.replaceAll(before, after)
  }
  if (path === join(archive, 'common.mjs')) {
    patch(
      'const { final, data } = await arm(side)',
      `
     const chosen=cfg.kind==='sync'?'B':'A'
     globalThis.aaProbe.open(side,chosen)
     const { final, data } = await arm(chosen)
     data.actual=chosen
     globalThis.aaProbe.close()
   `,
    )
  } else {
    assert.equal(path, join(archive, family + '.mjs'))
    patch(
      'const begin = now()',
      'const cpuBefore=process.threadCpuUsage()\n const begin = now()',
      family === 'world' ? 2 : 1,
    )
    patch('const end = now()', 'const end = now()\n globalThis.aaProbe.mark(begin,end,cpuBefore)')
    if (family === 'world')
      patch(
        'const delta = us(now() - begin)',
        'const end = now()\n globalThis.aaProbe.mark(begin,end,cpuBefore)\n const delta=us(end-begin)',
      )
  }
  return { contents: src, loader: 'js' }
}
async function compile(stage, family, host, aa = false) {
  const browser = host === 'web'
  const current = join(root, 'dist/multicore-04', stage)
  const pkg = read(join(current, 'package.json'))
  const name = (stage === 'B1' ? 'reference-' : aa ? 'aa-' : '') + family + '-' + host
  const outdir = join(work, name)
  const files = { main: join(archive, family + '.mjs') }
  if (family !== 'meter') files.worker = join(archive, 'worker.mjs')
  function entry(key, old) {
    const sub = '.' + key.slice(key.split('/')[0].length)
    const path = pkg.exports[sub]?.import
    assert(path?.startsWith('./dist/core/'))
    return resolve(old ? prior : current, 'core', path.slice(12))
  }
  const result = await bundle({
    entryPoints: files,
    outdir,
    outExtension: { '.js': '.mjs' },
    platform: browser ? 'browser' : 'node',
    bundle: true,
    format: 'esm',
    target: 'es2023',
    metafile: true,
    define: { WEB: String(browser) },
    logLevel: 'silent',
    banner: browser
      ? {}
      : {
          js: "import { createRequire } from 'node:module';const require=createRequire(import.meta.url)",
        },
    external: ['node:*'],
    mainFields: browser ? ['browser', 'module', 'main'] : ['module', 'main'],
    nodePaths: [join(root, 'node_modules')],
    absWorkingDir: root,
    tsconfigRaw: { compilerOptions: { useDefineForClassFields: true } },
    plugins: [
      {
        name: 'frozen-builds',
        setup(b) {
          if (aa)
            b.onLoad({ filter: /\.mjs$/ }, ({ path }) => {
              if (path === files.main || path === join(archive, 'common.mjs'))
                return aaSource(path, family)
            })
          b.onResolve({ filter: /^(baseline|everlight-engine)(\/|$)/ }, ({ path, importer }) => {
            const old =
              path.startsWith('baseline') ||
              importer.startsWith(prior + '/') ||
              importer.includes('/01/execution/terrain.mjs')
            return { path: entry(path, old) }
          })
          b.onResolve({ filter: /^(lab|legacy-lab|engine-internal|rendering)\// }, ({ path }) => {
            const [group, ...suffix] = path.split('/')
            const base = group === 'legacy-lab' ? join(prior, 'source') : current
            const sub =
              group === 'engine-internal'
                ? 'core'
                : group === 'rendering'
                  ? 'packages/rendering/src'
                  : 'examples/multi-world-runtime/lab'
            return { path: join(base, sub, ...suffix) }
          })
          b.onResolve({ filter: /packages\/rendering\/src\// }, ({ path, importer }) =>
            importer.includes('/01/execution/terrain.mjs')
              ? {
                  path: join(
                    prior,
                    'source',
                    'packages/rendering/src',
                    path.split('packages/rendering/src/')[1],
                  ),
                }
              : undefined,
          )
        },
      },
    ],
  })
  const hashes = Object.fromEntries(Object.keys(files).map((k) => [k, hash(join(outdir, k + '.mjs'))]))
  const witness = tasks.find((t) => t.stage === stage && t.host === host && t.family === family)
  const id = witness?.id ?? (browser ? 'fallback-1025-0-1-record' : undefined)
  if (!aa && id)
    assert.deepEqual(
      hashes,
      readCondition(stage, host, id).report.meta.hashes,
      'original bundle ' + name,
    )
  if (aa) assert(readFileSync(join(outdir, 'main.mjs'), 'utf8').includes('aaProbe.open'))
  console.log(
    name,
    hashes.main.slice(0, 16),
    aa ? 'diagnostic' : id ? 'matches ' + stage : 'B3 recomposition',
  )
  return { name, inputs: Object.keys(result.metafile.inputs).length, hashes }
}
const outputs = []
for (const args of [
  ['B1', 'execution', 'node'],
  ['B3', 'meter', 'web'],
  ...['meter', 'world', 'execution'].flatMap((f) => [
    ['B3', f, 'node'],
    ['B3', f, 'node', true],
  ]),
]) {
  outputs.push(await compile(...args))
}
const manifest = Object.fromEntries(outputs.map(({ name, ...rest }) => [name, rest]))
for (const t of tasks) assert(manifest[t.bundle])
for (const [name, record] of Object.entries(manifest))
  if (name.startsWith('aa-')) {
    const base = manifest[name.slice(3)]
    assert.equal(record.inputs, base.inputs)
    assert.equal(record.hashes.worker, base.hashes.worker)
    assert.notEqual(record.hashes.main, base.hashes.main)
  }
if (!existsSync(index)) writeFileSync(index, JSON.stringify(manifest, null, 2) + '\n', { flag: 'wx' })
else assert.deepEqual(manifest, read(index))
