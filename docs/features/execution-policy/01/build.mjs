import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'

const here = import.meta.dirname
const root = resolve(here, '../../../..')
const old = resolve(here, '../../multicore-execution/04')
const engine = join(root, 'packages/engine/src')
export const work = join(root, 'dist', 'policy-01')
export const sha = (data) => createHash('sha256').update(data).digest('hex')
export const fileId = (name) => sha(readFileSync(name))

// Only the experimental bundle needs the new table. Freeze one table per
// remote batch. Do not change prepare, the engine checkout or earlier fixtures.
function overlay(path) {
  let source = readFileSync(path, 'utf8')
  function replace(before, after) {
    assert.equal(source.split(before).length, 2, before)
    source = source.replace(before, after)
  }
  if (path === join(engine, 'execution/batch-remote.ts')) {
    replace(
      "const split = placement === 'prepare'",
      `const split = placement === 'prepare'
    const assignment = plan.source.adapter.id === 'policy.series' ? globalThis.policySlots : undefined
    const lane = (i:number) => assignment ? assignment[i] : i % width`,
    )
    replace('split || i % width === slot', 'split || lane(i) === slot')
    replace('i.index % width === slot', 'lane(i.index) === slot')
  } else if (path === join(old, 'transport.mjs')) {
    replace(
      'packet.audit = audit',
      `if (packet.value?.source?.sessions)
      globalThis.policyInstalls.push({slot,local:packet.value.slot,ids:packet.value.source.sessions.map(s=>s.scope.id)})
      packet.audit = audit`,
    )
  } else if (path === join(old, 'worker.mjs')) {
    source = "import { adapter as series } from 'policy-series'\n" + source
    replace('executionWorker([fields.adapter])', 'executionWorker([fields.adapter, series])')
  } else return
  return { contents: source, loader: path.endsWith('.ts') ? 'ts' : 'js' }
}
export async function compile(host) {
  const browser = host === 'web'
  const outdir = join(work, host)
  const lab = join(root, 'examples/multi-world-runtime/lab')
  const result = await build({
    absWorkingDir: root,
    entryPoints: { main: join(here, 'measure.mjs'), worker: join(old, 'worker.mjs') },
    outdir,
    outExtension: { '.js': '.mjs' },
    bundle: true,
    format: 'esm',
    target: 'es2023',
    platform: browser ? 'browser' : 'node',
    external: ['node:*'],
    metafile: true,
    mainFields: browser ? ['browser', 'module', 'main'] : ['module', 'main'],
    logOverride: { 'duplicate-object-key': 'silent' },
    tsconfig: join(root, 'tsconfig.json'),
    define: { WEB: String(browser) },
    banner: browser
      ? {}
      : {
          js: "import {createRequire} from 'node:module'; const require=createRequire(import.meta.url)",
        },
    alias: {
      'policy-series': join(here, 'series.mjs'),
      lab,
      'legacy-lab': lab,
      rendering: join(root, 'packages/rendering/src'),
      'engine-internal': engine,
    },
    plugins: [
      {
        name: 'temporary-placement',
        setup(b) {
          b.onLoad({ filter: /\/(batch-remote\.ts|transport\.mjs|worker\.mjs)$/ }, ({ path }) =>
            overlay(path),
          )
        },
      },
    ],
  })
  const inputs = Object.keys(result.metafile.inputs)
    .sort()
    .filter((n) => !n.startsWith('node_modules/'))
  for (const path of [
    join(engine, 'execution/batch-remote.ts'),
    join(old, 'transport.mjs'),
    join(old, 'worker.mjs'),
  ])
    assert(inputs.includes(relative(root, path)), path)
  assert(!inputs.some((x) => x.startsWith('dist/')), 'mixed source + dist')
  const files = Object.fromEntries(
    [
      ...inputs,
      'tsconfig.json',
      'package-lock.json',
      ...['build.mjs', 'run.mjs'].map((x) => relative(root, join(here, x))),
    ].map((n) => [n, fileId(join(root, n))]),
  )
  const identity = {
    files,
    source: sha(JSON.stringify(files)),
    main: fileId(join(outdir, 'main.mjs')),
    worker: fileId(join(outdir, 'worker.mjs')),
  }
  writeFileSync(join(outdir, 'build.json'), JSON.stringify(identity))
  return identity
}
