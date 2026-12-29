import { execFileSync } from 'node:child_process'
import { copyFile, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import assert from 'node:assert/strict'

const { version } = JSON.parse(await readFile('package.json', 'utf8'))
const archive = resolve('artifacts/everlight-engine-' + version + '.tgz')
const dir = await mkdtemp(join(tmpdir(), 'progressive-consumer-'))
const run = (bin, ...args) => execFileSync(bin, args, { cwd: dir, encoding: 'utf8', timeout: 120000 })
try {
  await writeFile(join(dir, 'package.json'), JSON.stringify({ private: true, type: 'module' }))
  await copyFile('tests/fixtures/progressive-consumer.mts', join(dir, 'consumer.mts'))
  run(
    'npm',
    'install',
    '--ignore-scripts',
    '--no-fund',
    '--no-audit',
    '--prefer-offline',
    '--no-package-lock',
    archive,
  )
  run(
    resolve('node_modules/.bin/tsc'),
    '--strict',
    '--skipLibCheck',
    '--module',
    'nodenext',
    '--target',
    'es2023',
    '--outDir',
    'build',
    'consumer.mts',
  )
  const result = JSON.parse(run(process.execPath, 'build/consumer.mjs'))
  assert.deepEqual(result, { receipts: [16, 31, 38], groups: 3 })
  console.log(result)
} catch (error) {
  if (error.stdout) console.error(error.stdout)
  throw error
} finally {
  await rm(dir, { recursive: true, force: true })
}
