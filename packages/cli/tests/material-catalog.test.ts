import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import {
  listCatalog,
  openCatalogEntry,
  catalogVariants,
  catalogHost,
} from '../../../examples/rendering/materials/catalog/index.js'
import { functions } from '../../../examples/rendering/materials/recipes.js'
import { materialAuthoring, materialTool } from '../../../examples/rendering/materials/tool.js'
import { createMaterialGraph } from '../../rendering/src/features/material/graph.js'
import { runCli } from '../src/cli.js'
import { createRegistry } from '../src/index.js'
import { materialResource } from '../src/material.js'
import { localEnvironment } from '../src/node.js'
import { pin, project } from './sessions.js'

test('project catalog → detached graph → revisioned edit → metre-exact CLI sample and reload', async (t) => {
  const { dir, flags } = await project(t)
  const registry = createRegistry(
    materialResource(materialTool, functions, materialAuthoring, {
      list: listCatalog,
      open: openCatalogEntry,
      variants: catalogVariants,
    }),
  )
  async function run(verb: string, args: string[], status = 0) {
    const result = await runCli(
      [verb, 'material', ...args, ...flags, '--json'],
      registry,
      'catalog',
      () => localEnvironment(dir),
    )
    assert.equal(result.code, status, result.stderr || result.stdout)
    const parsed = JSON.parse(result.stdout)
    return parsed.value ?? parsed.error
  }
  assert.equal((await run('list', ['--limit', '3'])).total, 903)
  const variants = await run('list', ['--key', 'brass'])
  assert.deepEqual(variants.variants, catalogVariants('brass'))
  const file = ['-f', 'desk.json']
  const created = await run('create', [...file, '--key', 'brass', '--variant', variants.variants[1]])
  const target = [...file, '--finish', created.finish]
  assert.equal(created.finish, 'catalog.x.brass')
  const read = async () => JSON.parse(await readFile(join(dir, 'desk.json'), 'utf8'))
  const before = await read()
  const commands = [
    '--commands',
    JSON.stringify([{ op: 'set', as: 'material', input: 'seed', value: 63 }]),
    ...pin(created.revision),
  ]
  const edited = await run('author', [...target, ...commands])
  assert.notEqual(created.digest, edited.digest)
  assert.equal((await run('author', [...target, ...commands], 1)).code, 'revision.conflict')
  const current = await read()
  assert.deepEqual(current.catalog, before.catalog)
  assert.equal(current.catalog.variant, variants.variants[1])
  const graph = createMaterialGraph({ ...catalogHost, source: current })
  const preview = graph.inspect('material', 'value', { width: 9, height: 9, extentM: [0.12, 0.12] })
  assert.ok(preview.ok)
  const report = await run('graph', [
    ...target,
    '--resolution',
    '9',
    '--node',
    'material',
    '--port',
    'value',
  ])
  assert.equal(report.digest, graph.read().digest)
  assert.deepEqual(report.preview.linearRgba, [...preview.value.planes[0]])
  const baked = await run('run', [...target, '--action', 'bake', '--resolution', '9'])
  assert.deepEqual(baked.extentM, [0.12, 0.12])
  assert.equal(baked.opticalResponse.length, 3)
  assert.deepEqual(baked.planes, [324, 324, 324, 324])
  const invalid = await run(
    'create',
    ['--key', 'brass', '--variant', 'does-not-exist', '-f', 'bad.json'],
    1,
  )
  assert.equal(invalid.code, 'material.catalog')
  await assert.rejects(readFile(join(dir, 'bad.json')))
})
