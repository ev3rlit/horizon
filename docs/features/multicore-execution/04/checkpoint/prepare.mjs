import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { inputId, inputs } from '../identity.mjs'
import { sha } from '../verify.mjs'

export const here = import.meta.dirname,
  root = resolve(here, '../../../../..')
export const work = join(root, 'dist/multicore-04/checkpoint')
export const read = (path) => JSON.parse(readFileSync(path))
const prior = join(root, 'dist/multicore-03/baseline')
const baseline = read(join(here, '../../03/baseline.json'))
const B3 = read(join(here, '../campaigns.json')).B3
export const hash = (path) => sha(readFileSync(path))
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
async function bundle(dir, host, outdir) {
  const browser = host === 'web'
  const pkg = read(join(dir, 'package.json'))
  const archive = join(here, '..')
  const worker = join(archive, 'worker.mjs')
  await build({
    entryPoints: { main: join(here, 'arm.mjs'), worker, pair: join(here, 'pair.mjs') },
    outdir,
    outExtension: { '.js': '.mjs' },
    platform: browser ? 'browser' : 'node',
    format: 'esm',
    bundle: true,
    target: 'es2023',
    define: { WEB: String(browser) },
    external: ['node:*'],
    mainFields: browser ? ['browser', 'module', 'main'] : ['module', 'main'],
    banner: browser
      ? {}
      : {
          js: "import { createRequire } from 'node:module';const require=createRequire(import.meta.url)",
        },
    tsconfigRaw: { compilerOptions: { useDefineForClassFields: true } },
    absWorkingDir: root,
    nodePaths: [join(root, 'node_modules')],
    plugins: [
      {
        name: 'checkpoint-comparison',
        setup(b) {
          // Give the untimed export and cross-resume probes the actual session and plan.
          b.onLoad({ filter: /\/world\.mjs$/ }, ({ path }) => {
            if (path !== join(archive, 'world.mjs')) return
            const str = readFileSync(path, 'utf8'),
              needle = 'installed: us(installed - start)'
            assert.equal(str.split(needle).length, 2)
            return {
              contents: str.replace(needle, 'session, ' + needle) + '\nexport {plan}\n',
              loader: 'js',
            }
          })
          b.onResolve({ filter: /^everlight-engine(\/|$)/ }, ({ path, importer }) => {
            const sub = '.' + path.slice('everlight-engine'.length)
            const entry = pkg.exports[sub]?.import
            assert(entry?.startsWith('./dist/core/'), path)
            return {
              path: join(importer.startsWith(prior + '/') ? prior : dir, 'core', entry.slice(12)),
            }
          })
          b.onResolve({ filter: /^(lab|legacy-lab|engine-internal|rendering)\// }, ({ path }) => {
            const [group, ...suffix] = path.split('/')
            const base = group === 'legacy-lab' ? join(prior, 'source') : dir
            const sub =
              group === 'engine-internal'
                ? 'core'
                : group === 'rendering'
                  ? 'packages/rendering/src'
                  : 'examples/multi-world-runtime/lab'
            return { path: join(base, sub, ...suffix) }
          })
        },
      },
    ],
  })
  return Object.fromEntries(['main', 'pair', 'worker'].map((n) => [n, hash(join(outdir, n + '.mjs'))]))
}
if (import.meta.main) {
  const id = process.argv[2]
  assert.match(id, /^(B3|C[12])$/)
  const { builds, patches } = read(join(here, 'builds.json'))
  assert.equal(inputId(root), builds.C2.tree)
  const before = id === 'B3'
  assert.equal(hash(join(root, 'package-lock.json')), baseline.lockfile.sha256)
  assert.equal(process.version, baseline.machine.node)
  assert.equal(core(join(prior, 'core')), baseline.build.sha256)
  const dir = before ? join(work, '../B3') : join(work, id)
  const tree = builds[id].tree
  if (!existsSync(dir)) {
    assert(!before)
    mkdirSync(dir, { recursive: true })
    for (const name of inputs) cpSync(join(root, name), join(dir, name), { recursive: true })
    if (id === 'C1') {
      const patch = join(here, 'C2.patch')
      assert.equal(hash(patch), patches.C2)
      execFileSync('git', ['apply', '--no-index', '--directory=' + relative(root, dir), '-R', patch], {
        cwd: root,
        stdio: 'inherit',
      })
    }
    execFileSync(
      join(root, 'node_modules/.bin/tsc'),
      ['-p', join(dir, 'tsconfig.core.json'), '--outDir', join(dir, 'core')],
      { cwd: root, stdio: 'inherit' },
    )
  }
  assert.equal(inputId(dir), tree)
  const source = core(join(dir, 'core'))
  if (before) assert.equal(source, B3.source)
  else assert.notEqual(source, B3.source)
  const receipt = { id, tree, source }
  for (const host of ['node', 'web'])
    receipt[host] = await bundle(dir, host, join(work, id + '-' + host))
  assert.deepEqual(receipt, builds[id])
  const path = join(work, id + '.json')
  if (existsSync(path)) assert.deepEqual(read(path), receipt)
  else writeFileSync(path, JSON.stringify(receipt, null, 2) + '\n', { flag: 'wx' })
  console.log(receipt)
}
