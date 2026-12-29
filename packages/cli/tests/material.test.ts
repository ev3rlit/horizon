import { functions } from '../../../examples/rendering/materials/recipes.js'
import assert from 'node:assert/strict'
import test from 'node:test'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { PNG } from 'pngjs'
import wall from '../../../docs/features/procedural-material/verification/wall.source.json'
import { materialTool } from '../../../examples/rendering/materials/tool.js'
import { runCli } from '../src/cli.js'
import { createRegistry } from '../src/index.js'
import { materialResource } from '../src/material.js'
import { localEnvironment } from '../src/node.js'
import { pin, project } from './sessions.js'

const registry = createRegistry(materialResource(materialTool, functions))
test('Material inspection, checked edit, guarded export and revision conflicts use one project library', async (t) => {
  const { dir, flags } = await project(t)
  const path = join(dir, 'wall.json')
  const initial = JSON.stringify(wall, null, 2)
  await writeFile(path, initial)
  async function run(args: string[], status = 0) {
    const response = await runCli([...args, ...flags, '--json'], registry, 'material', () =>
      localEnvironment(dir),
    )
    assert.equal(response.code, status, response.stderr || response.stdout)
    return JSON.parse(response.stdout)
  }
  assert.equal((await run(['get', 'material'])).value.installed, true)
  const file = ['material', '-f', 'wall.json', '--finish', 'concrete']
  const located = [...file, '--call', 'paint']
  const inspect = (await run(['inspect', ...located])).value
  assert.equal(inspect.selected.options.gain, 0.9)
  assert.equal(
    inspect.signatures.find((x: { use: string }) => x.use === 'tone@1').options.properties.gain.maximum,
    1,
  )
  assert.deepEqual(inspect.selected.affects, ['skin', 'rain'])
  assert.equal(inspect.locations.length, 5)
  const edit = ['edit', ...located, '--field', 'gain', '--value']
  const bad = await run([...edit, '1.2', '--dry-run'], 1)
  assert.equal(bad.error.code, 'feature.expand')
  assert.equal(bad.error.cause.cause.code, 'schema.invalid')
  assert.equal(bad.error.path.join('.'), 'program.compose.1.options.body.compose.2.options.gain')
  const preview = (await run([...edit, '0.7', '--dry-run'])).value
  assert.equal(preview.before, 0.9)
  assert.equal(preview.after, 0.7)
  assert.equal(await readFile(path, 'utf8'), initial)
  assert.equal((await run([...edit, '0.7'], 1)).error.code, 'revision.required')
  const commit = [...edit, '0.7', ...pin(inspect.revision)]
  assert.equal((await run(commit)).value.nextRevision, preview.nextRevision)
  assert.equal((await run(commit, 1)).error.code, 'revision.conflict')
  assert.equal(
    JSON.parse(await readFile(path, 'utf8')).program.compose[1].options.body.compose[2].options.gain,
    0.7,
  )
  const bake = ['run', ...file, '--resolution', '4', '--action']
  assert.deepEqual((await run([...bake, 'bake'])).value.planes, [64, 64, 64, 64])
  const save = [
    ...bake,
    'export',
    '--target',
    'png',
    '--output',
    'swatch.png',
    ...pin(preview.nextRevision),
  ]
  assert.equal((await run([...save, '--read-only'], 1)).error.code, 'permission.denied')
  const receipt = (await run(save)).value
  const bytes = await readFile(join(dir, 'swatch.png'))
  assert.equal(receipt.byteLength, bytes.length)
  assert.equal(PNG.sync.read(bytes).width, 4)
  assert.equal((await run(save, 1)).error.code, 'revision.conflict')
  assert.deepEqual(await readFile(join(dir, 'swatch.png')), bytes)
  for (const target of ['wgsl', 'glsl']) {
    const output = 'wall.' + target
    const emitted = (
      await run([
        ...bake,
        'export',
        '--target',
        target,
        '--output',
        output,
        ...pin(preview.nextRevision),
      ])
    ).value
    assert.ok(emitted.modules.length > 0 && emitted.bindings.length > 0)
    const shader = await readFile(join(dir, output), 'utf8')
    if (target === 'wgsl') assert.match(shader, /@fragment/)
    else {
      assert.match(shader, /^#version 300 es/)
      assert.match(emitted.vertex, /^#version 300 es/)
    }
  }
  const failure = await run(['inspect', ...located, '--call', 'unknown'], 1)
  assert.equal(failure.error.code, 'render.materialBody')
})

test('Material jobs keep search reports separate from the approved document and reject stale exports', async (t) => {
  const { dir, flags } = await project(t)
  const file = join(dir, 'wall.json')
  const initial = JSON.stringify(wall)
  await writeFile(file, initial)
  const ref = {
    width: 8,
    height: 8,
    extentM: [1.15, 1.15],
    color: Array(3 * 64).fill(0.4),
    roughness: Array(64).fill(0.7),
  }
  await writeFile(join(dir, 'reference.json'), JSON.stringify(ref))
  const args = ['material', '-f', 'wall.json', '--finish', 'concrete', ...flags, '--json']
  async function run(words: string[], commands = registry) {
    const response = await runCli(words, commands, 'material', () => localEnvironment(dir))
    return JSON.parse(response.stdout)
  }
  for (const action of ['compile', 'render', 'profile', 'benchmark', 'optimize']) {
    const compare = action === 'benchmark' || action === 'optimize'
    const report = await run([
      'run',
      ...args,
      '--action',
      action,
      '--resolution',
      '8',
      ...(compare ? ['--reference', 'reference.json'] : []),
    ])
    assert.ok(report.ok, JSON.stringify(report.error))
    if (action === 'optimize') assert.ok(report.value.search.trials.length > 0)
    if (action === 'profile') assert.equal(report.value.gpuMs, null)
    if (action === 'benchmark') assert.ok(report.value.report)
    if (action === 'render') assert.equal(report.value.preview.width, 8)
  }
  assert.equal(await readFile(file, 'utf8'), initial)
  const revision = localEnvironment(dir).documents!.revision(initial)
  const stale = createRegistry(
    materialResource(async (request) => {
      const reply = await materialTool(request)
      await writeFile(file, initial + '\n')
      return reply
    }),
  )
  const failed = await run(
    [
      'run',
      ...args,
      '--resolution',
      '4',
      '--action',
      'export',
      '--target',
      'png',
      '--output',
      'out.png',
      ...pin(revision),
    ],
    stale,
  )
  assert.equal(failed.error.code, 'revision.conflict')
  await assert.rejects(readFile(join(dir, 'out.png')), { code: 'ENOENT' })
  const unbound = await run(['inspect', ...args], createRegistry())
  assert.equal(unbound.error.code, 'material.unavailable')
})
