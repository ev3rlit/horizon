import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { build } from 'esbuild'
import { pathToFileURL } from 'node:url'

export const here = import.meta.dirname,
  root = resolve(here, '../../../..')
export const work = join(root, 'dist/policy-04')
export const hash = (value) => createHash('sha256').update(value).digest('hex')
export const sha = (file) => hash(readFileSync(file))
export const read = (file) => JSON.parse(readFileSync(file))
export const write = (file, data, flag = 'wx') =>
  writeFileSync(file, JSON.stringify(data, null, 2) + '\n', { flag })

const baseline = join(root, 'dist/policy-03/everlight-engine-0.2.0.tgz')
const identity = readFileSync(join(here, '../03/results/identity.txt'), 'utf8')
export async function compile(version = 'v03', archive = baseline, action) {
  assert(/^(v03|B[12])$/.test(version))
  if (version === 'v03') assert(identity.includes(sha(archive) + '  dist/policy-03/'))
  const cwd = join(work, version),
    install = join(cwd, 'node_modules/everlight-engine')
  mkdirSync(cwd, { recursive: true })
  if (!existsSync(join(cwd, 'installed.json'))) {
    write(join(cwd, 'package.json'), { private: true, type: 'module' }, 'w')
    write(join(cwd, 'tsconfig.json'), { compilerOptions: { target: 'ES2023' } }, 'w')
    execFileSync(
      'npm',
      [
        'install',
        '--ignore-scripts',
        '--no-package-lock',
        '--no-fund',
        '--no-audit',
        '--prefer-offline',
        resolve(archive),
      ],
      { cwd, stdio: 'inherit' },
    )
    write(join(cwd, 'installed.json'), { archive: sha(archive) })
  }
  assert.equal(read(join(cwd, 'installed.json')).archive, sha(archive))
  if (action === 'install') return
  const output = { version, archive: sha(archive), dependencies: {}, sources: {}, hosts: {} }
  const record = (table, key, path) => {
    table[key] = sha(path)
  }
  for (const path of ['package-lock.json', 'package.json', 'tsconfig.core.json', 'tsconfig.json'])
    record(output.sources, path, join(root, path))
  for (const name of ['build.mjs', 'run.mjs', '../02/matrix.json', '../02/plan.mjs']) {
    const path = join(here, name)
    record(output.sources, relative(root, path), path)
  }
  // First bundle fixtures with all public engine imports left unresolved.
  // The second build resolves those imports from the separately installed tarball.
  for (const host of ['node', 'chrome']) {
    const web = host === 'chrome',
      outdir = join(cwd, host),
      app = join(outdir, 'app')
    const common = {
      logOverride: { 'duplicate-object-key': 'silent' },
      bundle: true,
      platform: web ? 'browser' : 'node',
      target: 'es2023',
      format: 'esm',
      metafile: true,
      define: { WEB: String(web) },
      mainFields: ['module', 'main'],
      outExtension: { '.js': '.mjs' },
    }
    const fixture = await build({
      ...common,
      absWorkingDir: root,
      entryPoints: ['main', 'worker'].map((n) => join(here, n + '.mjs')),
      outdir: app,
      external: ['everlight-engine', 'everlight-engine/*', 'platform', 'zod'],
      tsconfigRaw: {},
    })
    for (const name of Object.keys(fixture.metafile.inputs).sort()) {
      assert(!name.includes('packages/engine/src'), name)
      record(output.sources, name, join(root, name))
    }
    const result = await build({
      ...common,
      absWorkingDir: cwd,
      entryPoints: ['main', 'worker'].map((n) => join(app, n + '.mjs')),
      alias: { platform: 'everlight-engine/cpu/' + (web ? 'web' : 'node') },
      outdir,
      banner: web
        ? {}
        : {
            js: "import {createRequire} from 'node:module';const require=createRequire(import.meta.url)",
          },
    })
    const inputs = Object.keys(result.metafile.inputs).sort()
    assert(inputs.includes('node_modules/everlight-engine/dist/core/execution/policy-host.js'))
    assert(
      !inputs.some(
        (path) => path.includes('packages/engine/src') || (web && path.includes('/cpu/node.js')),
      ),
    )
    for (const name of inputs.filter((n) => n.startsWith('node_modules/')))
      record(output.dependencies, name, join(cwd, name))
    output.hosts[host] = Object.fromEntries(
      ['main', 'worker'].map((n) => [n, sha(join(outdir, n + '.mjs'))]),
    )
  }
  output.source = hash(JSON.stringify(output.sources))
  output.compiled = hash(JSON.stringify(output.dependencies))
  const target = join(cwd, 'build.json')
  write(target, output, 'w')
  console.log(version, output.source, output.compiled)
}

if (pathToFileURL(resolve(process.argv[1])).href === import.meta.url)
  await compile(...process.argv.slice(2))
