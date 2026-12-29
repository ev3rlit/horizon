import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { functions } from '../../../examples/rendering/materials/recipes.js'
import { materialAuthoring, materialTool } from '../../../examples/rendering/materials/tool.js'
import { runCli } from '../src/cli.js'
import { createRegistry } from '../src/index.js'
import { materialResource } from '../src/material.js'
import { localEnvironment } from '../src/node.js'
import { pin, project } from './sessions.js'

test('project CLI creates, reviews and replays an editable material graph with named functions', async (t) => {
  const { dir, flags } = await project(t)
  const registry = createRegistry(materialResource(materialTool, functions, materialAuthoring))
  async function run(verb: string, args: string[] = [], status = 0) {
    const response = await runCli(
      [verb, 'material', '-f', 'finish.json', '--finish', 'stone', ...args, ...flags, '--json'],
      registry,
      'graph',
      () => localEnvironment(dir),
    )
    assert.equal(response.code, status, response.stderr || response.stdout)
    const result = JSON.parse(response.stdout)
    return result.value ?? result.error
  }
  const created = await run('create')
  const before = await readFile(join(dir, 'finish.json'), 'utf8')
  assert.equal((await run('create', [], 1)).code, 'revision.conflict')
  assert.equal((await run('graph')).valid, false)
  const commands = [
    '--commands',
    JSON.stringify([
      { op: 'add', as: 'base', use: 'surface@1' },
      { op: 'add', as: 'rain', use: 'wet@1' },
      { op: 'connect', as: 'rain', input: 'from', from: { ref: 'base' } },
      { op: 'output', as: 'rain' },
      { op: 'extract', as: 'coating', use: 'coating@1', calls: ['rain'] },
    ]),
  ]
  const preview = await run('author', [...commands, '--dry-run'])
  assert.equal(preview.valid, true)
  assert.equal(preview.proposal.definitions[0].use, 'coating@1')
  assert.equal(await readFile(join(dir, 'finish.json'), 'utf8'), before)
  assert.equal((await run('author', commands, 1)).code, 'revision.required')
  const commit = await run('author', [...commands, ...pin(created.revision)])
  assert.equal(commit.nextRevision, preview.nextRevision)
  assert.equal(
    (await run('author', [...commands, ...pin(created.revision)], 1)).code,
    'revision.conflict',
  )
  const graph = await run('graph', [
    '--node',
    'coating',
    '--resolution',
    '4',
    '--inputs',
    '{"weather.rain":0.8}',
  ])
  assert.deepEqual(graph.trace.inputs, ['base'])
  assert.equal(graph.preview.linearRgba.length, 64)
  assert.equal((await run('inspect', ['--call', 'coating'])).selected.use, 'coating@1')
  assert.deepEqual(
    (await run('run', ['--resolution', '4', '--action', 'bake'])).planes,
    [64, 64, 64, 64],
  )
  const remove = ['--commands', '[{"op":"remove","as":"base"}]', ...pin(commit.nextRevision)]
  assert.equal((await run('author', remove, 1)).code, 'material.invalid')
  assert.equal((await run('author', [...remove, '--draft'])).valid, false)
})

test('an exported assistant request must be reviewed against the exact candidate before commit', async (t) => {
  const { dir, flags } = await project(t)
  const registry = createRegistry(materialResource(materialTool, functions, materialAuthoring))
  async function run(verb: string, args: string[] = [], status = 0) {
    const response = await runCli(
      [verb, 'material', '-f', 'wall.json', '--finish', 'wall', ...args, ...flags, '--json'],
      registry,
      'review',
      () => localEnvironment(dir),
    )
    assert.equal(response.code, status, response.stderr || response.stdout)
    const result = JSON.parse(response.stdout)
    return result.value ?? result.error
  }
  const created = await run('create')
  const output = 'request.json'
  await run('request', ['--prompt', 'winter', '--output', output, ...pin(created.revision)])
  const request = JSON.parse(await readFile(join(dir, output), 'utf8'))
  assert.equal(request.baseDigest, created.digest)
  assert.ok(request.catalog.some((c: { use: string }) => c.use === 'coat@1'))
  assert.equal(request.responseSchema.properties.kind.const, 'material.proposal')
  const proposal = {
    kind: 'material.proposal',
    version: 1,
    baseDigest: request.baseDigest,
    title: 'Limestone',
    commands: [{ op: 'add', use: 'surface@1', as: 'pale' }],
  }
  const response = join(dir, 'response.json')
  await writeFile(response, JSON.stringify(proposal))
  const args = ['--proposal', 'response.json']
  const review = await run('author', [...args, '--dry-run'])
  assert.equal(review.title, 'Limestone')
  assert.deepEqual(review.diff.added, ['pale'])
  const apply = [...args, ...pin(created.revision)]
  assert.equal((await run('author', apply, 1)).code, 'material.review')
  const approved = [...apply, '--reviewed-digest', review.digest]
  await writeFile(
    response,
    JSON.stringify({ ...proposal, commands: [{ op: 'add', use: 'brushed@1', as: 'metal' }] }),
  )
  assert.equal((await run('author', approved, 1)).code, 'material.review')
  await writeFile(response, JSON.stringify(proposal))
  assert.equal((await run('author', approved)).digest, review.digest)
  assert.equal((await run('author', [...args, '--dry-run'], 1)).code, 'render.material.graph')
})
