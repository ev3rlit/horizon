// Verify the published headless package and the optional TypeScript rendering
// entry in an installation without workspace path aliases.
import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { build } from 'esbuild'

const { name, version } = JSON.parse(readFileSync('package.json', 'utf8'))
const folder = realpathSync(mkdtempSync(join(tmpdir(), 'everlight-terrain-')))
const run = (bin, args) => execFileSync(bin, args, { cwd: folder, stdio: 'inherit' })
try {
  writeFileSync(join(folder, 'package.json'), JSON.stringify({ private: true, type: 'module' }))
  run('npm', [
    'install',
    '--ignore-scripts',
    '--install-links',
    '--no-audit',
    '--no-fund',
    '--prefer-offline',
    resolve('artifacts', name + '-' + version + '.tgz'),
    resolve('packages/rendering'),
  ])
  copyFileSync('tests/fixtures/execution/terrain-consumer.mts', join(folder, 'sample.mts'))
  run(resolve('node_modules/.bin/tsc'), [
    '--target',
    'es2023',
    '--module',
    'ESNext',
    '--moduleResolution',
    'Bundler',
    '--strict',
    '--skipLibCheck',
    '--noEmit',
    '--types',
    'node',
    '--typeRoots',
    resolve('node_modules/@types'),
    'sample.mts',
  ])
  await build({
    absWorkingDir: folder,
    entryPoints: ['sample.mts'],
    bundle: true,
    format: 'esm',
    platform: 'node',
    target: 'node24',
    external: ['everlight-engine/*'],
    outfile: 'sample.mjs',
  })
  run(process.execPath, ['sample.mjs'])
  console.log('Verified installed terrain execution with serial, resident and split preparation owners')
} finally {
  rmSync(folder, { force: true, recursive: true })
}
