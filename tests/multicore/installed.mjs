// Build and pack first. This test installs the actual archive outside the checkout.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFile, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const pkg = async (name) => JSON.parse(await readFile(name, 'utf8'))
const { version } = await pkg('package.json')
const archive = resolve('artifacts', 'everlight-engine-' + version + '.tgz')
const root = await mkdtemp(join(await realpath(tmpdir()), 'everlight-multicore-'))
const run = (file, args) => execFileSync(file, args, { cwd: root, stdio: 'inherit', timeout: 300000 })
try {
  const consumer = 'tests/fixtures/execution'
  const fixture = 'tests/multicore/installed.mts'
  await mkdir(join(root, consumer), { recursive: true })
  await mkdir(join(root, 'tests/multicore'), { recursive: true })
  await copyFile(join(consumer, 'package.json'), join(root, 'package.json'))
  for (const file of [fixture, join(consumer, 'consumer.mts'), join(consumer, 'series.ts')])
    await copyFile(file, join(root, file))
  const tool = async (name) => name + '@' + (await pkg('node_modules/' + name + '/package.json')).version
  run('npm', [
    'install',
    '--prefer-offline',
    '--no-fund',
    '--no-audit',
    '--no-package-lock',
    '--ignore-scripts',
    archive,
    await tool('typescript'),
    await tool('@types/node'),
  ])
  const installed = join(root, 'node_modules', 'everlight-engine')
  assert.equal(await realpath(installed), installed)
  assert.equal((await pkg(join(installed, 'package.json'))).version, version)
  const negativeTypeChecks = (await readFile(join(root, fixture), 'utf8')).match(
    /@ts-expect-error/g,
  )?.length
  assert.equal(negativeTypeChecks, 10)
  // Reject stale packages even when their semver matches the checkout.
  for (const name of [
    'composition/broadcast',
    'cpu/internal',
    'worlds/resident-session',
    'execution/batch',
    'hosting/world-control',
  ]) {
    for (const suffix of ['.js', '.d.ts']) {
      const file = join('dist/core', name + suffix)
      const bytes = await readFile(join(installed, file))
      assert.ok(bytes.equals(await readFile(file)), 'Repack changed file ' + file)
      assert.doesNotMatch(bytes.toString(), /examples\/multi-world-runtime|multicore-execution\/01/)
    }
  }
  await writeFile(
    join(root, 'tsconfig.json'),
    JSON.stringify({
      compilerOptions: {
        module: 'NodeNext',
        target: 'ES2023',
        types: ['node'],
        strict: true,
        rootDir: '.',
        outDir: 'build',
        skipLibCheck: false,
      },
      files: [fixture, join(consumer, 'consumer.mts'), join(consumer, 'series.ts')],
    }),
  )
  run(process.execPath, ['node_modules/typescript/bin/tsc', '-p', '.'])
  for (const file of ['tests/multicore/installed.mjs', join(consumer, 'consumer.mjs')])
    run(process.execPath, [join('build', file)])
  console.log(
    JSON.stringify({
      version,
      sha256: createHash('sha256')
        .update(await readFile(archive))
        .digest('hex'),
      node: process.version,
      negativeTypeChecks,
      executionConsumer: 'serial, sessions, prepare',
    }),
  )
} finally {
  await rm(root, { force: true, recursive: true })
}
