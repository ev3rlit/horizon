import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { createHash } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { inputId } from '../../04/identity.mjs'
import { hash, read, root } from '../../04/checkpoint/prepare.mjs'

export const here = import.meta.dirname
export const work = join(root, 'dist/multicore-05/independent')
const prior = join(root, 'dist/multicore-03/baseline')
const archive = resolve(here, '../../04')
const baseline = read(resolve(here, '../../03/baseline.json'))
export const seal = 'd509cfc4ec0c4b0109c50f3c1c25c788cce4f00e2dd7ea2de1f896d6a32d7624'
function fixed(path, sha) {
  const file = resolve(here, path)
  assert.equal(hash(file), sha)
  return read(file)
}
export const plan = fixed('fresh.json', seal)
export const studies = {
  original: {
    ...fixed(
      '../../02/acceptance.json',
      '1c4c98ef0ebc0a3a7ad4ac109da367da4eb5889ab2e93c29666c40a8e2ed3e26',
    ).holdout,
    ...fixed(
      '../../02/execution-acceptance.json',
      '599f5cc81b7fe68bd11cc0491b7538c1e20aa778e6c2c9be2381744349ca4d0b',
    ).holdout,
  },
  fresh: plan.fresh,
}
function core(dir) {
  const h = createHash('sha256')
  for (const name of readdirSync(dir, { recursive: true })
    .filter((p) => p.endsWith('.js'))
    .sort())
    h.update(name)
      .update('\0')
      .update(readFileSync(join(dir, name)))
      .update('\0')
  return h.digest('hex')
}

// Only the archived measurement adapters are extended. Leave engine code and 04 sources intact.
function adapt(path, audit) {
  let src = readFileSync(path, 'utf8')
  function patch(before, after) {
    assert.equal(src.split(before).length, 2, before)
    src = src.replace(before, after)
  }
  if (path === join(archive, 'execution.mjs')) patch('? 1 : 4)', '? 1 : (cfg.owners ?? 4))')
  if (path === join(archive, 'world.mjs') && audit) {
    patch('installed: us(installed - start)', 'session, installed: us(installed - start)')
    src += '\nexport {plan}\n'
  }
  if (path === join(archive, 'meter.mjs')) {
    patch(
      "else live.post(handle, 'sample', 1)",
      "else live.post(handle, 'sample', cfg.inputs[j % cfg.inputs.length])",
    )
    patch(
      '            goal *',
      'Array.from({length:goal}, (_, k)=>cfg.inputs[k % cfg.inputs.length]).reduce((s,x)=>s+x,0) *',
    )
    if (audit) src += '\nexport {declaration}\n'
  }
  if (audit && path === join(archive, 'transport.mjs'))
    patch('packet.audit = audit', 'globalThis.traceAssignment?.(slot,packet.value);packet.audit=audit')
  if (audit && path === join(archive, 'transport.mjs'))
    patch(
      'receive(data)',
      'if(globalThis.probe)globalThis.probe(slot,()=>receive(data));else receive(data)',
    )
  return { contents: src, loader: 'js' }
}
export async function compile(host, version, audit) {
  assert.equal(process.version, baseline.machine.node)
  const lock = hash(join(root, 'package-lock.json'))
  if (version === 'C2') assert.equal(lock, baseline.lockfile.sha256)
  assert.equal(core(join(prior, 'core')), baseline.build.sha256)
  const current = version === 'C2' ? join(root, 'dist/multicore-04/checkpoint/C2') : root
  const emitted = current === root ? join(root, 'dist/core') : join(current, 'core')
  const tree = inputId(current),
    source = core(emitted)
  if (version === 'C2') {
    assert.equal(tree, plan.tree)
    assert.equal(source, 'ac05ec48765f3d2956845ae1a0123ba9e9f2788b827618306f99f150d62338f2')
  }
  const browser = host === 'web'
  const pkg = read(join(current, 'package.json'))
  const files = {
    main: join(here, audit ? 'audit.mjs' : 'pairs.mjs'),
    worker: join(archive, 'worker.mjs'),
  }
  const outdir = join(work, version + '-' + host + '-' + (audit ? 'audit' : 'pairs'))
  function entry(key, old) {
    const sub = '.' + key.slice(key.split('/')[0].length)
    const path = pkg.exports[sub]?.import
    assert(path?.startsWith('./dist/core/'))
    return resolve(old ? join(prior, 'core') : emitted, path.slice(12))
  }
  await build({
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
          b.onLoad({ filter: /\.mjs$/ }, ({ path }) => {
            if (
              ['execution', 'world', 'meter', 'transport'].some(
                (n) => path === join(archive, n + '.mjs'),
              )
            )
              return adapt(path, audit)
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
            if (group === 'engine-internal') return { path: join(emitted, ...suffix) }
            const base = group === 'legacy-lab' ? join(prior, 'source') : current
            const sub =
              group === 'rendering' ? 'packages/rendering/src' : 'examples/multi-world-runtime/lab'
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
  return {
    outdir,
    build: {
      tree,
      source,
      hashes,
      seal,
      p0: baseline.build.sha256,
      ...(version === 'C2' ? {} : { lock }),
    },
  }
}
