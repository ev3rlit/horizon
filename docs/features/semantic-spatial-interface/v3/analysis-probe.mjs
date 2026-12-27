// Run from the checkout. Only the build harness has access to local source.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildSync } from 'esbuild'

const here = fileURLToPath(new URL('.', import.meta.url))
const root = resolve(here, '../../../..')
const scratch = mkdtempSync(join(tmpdir(), 'everlight-v3-'))
const modules = join(scratch, 'node_modules')
const engine = join(modules, 'everlight-engine')
const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const expose = (name) => {
  assert.ok(Object.hasOwn(manifest.dependencies, name))
  symlinkSync(join(root, 'node_modules', name), join(modules, name), 'dir')
}
function run(...args) {
  execFileSync(process.execPath, ['analysis-consumer.mjs', ...args], {
    cwd: scratch,
    stdio: 'inherit',
    env: { PATH: process.env.PATH },
  })
}
try {
  mkdirSync(engine, { recursive: true })
  copyFileSync(join(root, 'package.json'), join(engine, 'package.json'))
  // Rebuild the core in isolation so a stale local dist cannot make this pass.
  execFileSync(
    process.execPath,
    [
      'node_modules/typescript/bin/tsc',
      '-p',
      'tsconfig.core.json',
      '--noEmitOnError',
      '--outDir',
      join(engine, 'dist/core'),
      '--declarationMap',
      'false',
    ],
    { cwd: root, stdio: 'inherit' },
  )
  copyFileSync(join(here, 'analysis-consumer.mjs'), join(scratch, 'analysis-consumer.mjs'))
  for (const name of ['zod', 'yaml', 'jsonc-parser', 'temporal-polyfill']) expose(name)
  run()

  // A separate web control. Compile the two fixtures independently, keeping imports external.
  for (const name of ['react', 'react-dom']) expose(name)
  for (const name of ['everlight', 'relay', 'foundation']) {
    const result = buildSync({
      absWorkingDir: join(here, 'foundations/design'),
      entryPoints: [name + '.tsx'],
      bundle: true,
      packages: 'external',
      jsx: 'automatic',
      format: 'esm',
      outfile: join(scratch, name + '.mjs'),
      metafile: true,
    })
    const inputs = Object.keys(result.metafile.inputs).sort()
    assert.deepEqual(inputs, [...new Set(['foundation.tsx', name + '.tsx'])].sort())
  }
  run('web')
} finally {
  rmSync(scratch, { recursive: true, force: true })
}
