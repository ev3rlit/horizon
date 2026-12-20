// The installed tarball must work without the repository, DOM, a GPU or Three.js.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const manifest = JSON.parse(await readFile('packages/terrain-deformation/package.json', 'utf8'))
const archive = resolve(
  'artifacts',
  manifest.name.slice(1).replace('/', '-') + '-' + manifest.version + '.tgz',
)
const root = await mkdtemp(join(tmpdir(), 'everlight-deformation-consumer-'))
const run = (...args) => execFileSync(process.execPath, args, { cwd: root, encoding: 'utf8' })
const typescript = resolve('node_modules/typescript/bin/tsc')
try {
  await writeFile(join(root, 'package.json'), JSON.stringify({ private: true, type: 'module' }))
  run(
    process.env.npm_execpath,
    'install',
    '--offline',
    '--ignore-scripts',
    '--no-fund',
    '--no-audit',
    '--cache',
    join(root, 'cache'),
    archive,
  )
  const installed = join(root, 'node_modules', manifest.name)
  const pkg = JSON.parse(await readFile(join(installed, 'package.json'), 'utf8'))
  assert.equal(pkg.name, '@everlight/terrain-deformation')
  assert.equal(pkg.version, manifest.version)
  assert.deepEqual(pkg.dependencies ?? {}, {})
  assert.deepEqual(Object.keys(pkg.exports).sort(), ['.', './webgpu'])
  const guide = await readFile(join(installed, 'README.md'), 'utf8')
  const code = guide.split('```js\n')[1].split('```')[0]
  await writeFile(
    join(root, 'walk.mjs'),
    code +
      `
    import assert from 'node:assert/strict'
    assert(heel.height < 12 && heel.compaction > 0)
    assert(field.heightAt(0,-0.1) > heel.height)
    assert(field.heightAt(3,4) === 12)
    const gpu = await import('@everlight/terrain-deformation/webgpu')
    assert.match(gpu.deformationWGSL(2, 6), /@group\\(2\\) @binding\\(6\\)/)
  `,
  )
  run('walk.mjs')
  // The default types must be usable by headless Node workers without lib.dom.
  const common = ['--strict', '--target', 'ES2022', '--module', 'NodeNext', '--noEmit']
  await writeFile(
    join(root, 'worker.ts'),
    `
    import { DeformationField, materials, type SurfaceContact } from '@everlight/terrain-deformation'
    const field = new DeformationField({ material: { ...materials.sand, recovery: 30 } })
    const tire: SurfaceContact = { brush:'tire', width:0.2, length:0.25, duration:0.1,
      x:0,z:0,from:{x:-1,z:0},pressurePa:35000 }
    field.apply(tire)
    // @ts-expect-error pressure and normal force are mutually exclusive
    field.apply({ ...tire, normalForce:1500 })
    const y: number = field.heightAt(0,0)
  `,
  )
  run(typescript, ...common, '--lib', 'ES2022', 'worker.ts')
  const webgpu = guide.split('```ts\n')[1].split('```')[0]
  await writeFile(join(root, 'render.ts'), webgpu)
  run(typescript, ...common, '--lib', 'ES2022,DOM', 'render.ts')
  console.log('PASS offline tarball install, ESM runtime, CPU-only types and WebGPU guide')
} finally {
  await rm(root, { recursive: true, force: true })
}
