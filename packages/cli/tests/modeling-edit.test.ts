import assert from 'node:assert/strict'
import test from 'node:test'
import { readFile, readdir, writeFile, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { parse, stringify } from 'yaml'
import { armorSource } from '../../../examples/procedural-modeling/armor.js'
import { plantAssets, plantSource } from '../../../examples/procedural-modeling/p4-plant.js'
import {
  openModelDocument,
  inspectModelArguments,
  proposeModelEdit,
} from '../../engine/src/modeling/index.js'
import { value, problem } from '../../../tests/support/operation.js'
import { opening } from './model-session.js'
import { localEnvironment } from '../src/node.js'

const edit = ['edit', 'model', '-f']
const width = ['--call', 'plate', '--field', 'width', '--value', '8']
for (const format of ['json', 'yaml'])
  test(
    'P3-D shares a located, guarded proposal across CLI and structured requests in ' + format,
    async (t) => {
      const { run, dir } = await opening(t)
      const file = 'armor.' + format
      const path = join(dir, file)
      const before =
        format === 'json' ? JSON.stringify(armorSource(), null, 2) : stringify(armorSource())
      await writeFile(path, before)
      const info = (await run(['inspect', 'model', '-f', file, '--part', 'starboard'])).value
      assert.equal(info.model.parts[1].volume, 240)
      assert.deepEqual(info.arguments[0].affects, ['port', 'starboard'])
      assert.equal(
        info.arguments.find((x: { call: string }) => x.call === 'lift'),
        undefined,
      )
      const preview = (await run([...edit, file, ...width, '--dry-run', '--read-only'])).value
      assert.equal(preview.model.parts[1].volume, 192)
      assert.equal(preview.revision, info.revision)
      assert.deepEqual(preview.locations[0], info.arguments[0].source)
      assert.equal(
        before.slice(preview.locations[0].start.offset, preview.locations[0].end.offset),
        '10',
      )
      assert.equal(await readFile(path, 'utf8'), before)
      const apply = [...edit, file, '--with', '-', '--expected-revision', info.revision]
      const [request] = preview.requests
      const incomplete = await run(apply, 1, [
        request,
        { ...request, edit: { ...request.edit, field: 'height', value: -1 }, before: 4 },
      ])
      assert.equal(incomplete.error.code, 'schema.invalid')
      assert.equal(await readFile(path, 'utf8'), before)
      assert.equal((await run(apply, 1, { ...request, affects: ['port'] })).error.code, 'model.affects')
      assert.equal((await run([...edit, file, ...width], 1)).error.code, 'revision.required')
      const lock = join(dir, '.' + file + '.everlight.lock')
      await writeFile(lock, 'another owner')
      assert.equal((await run(apply, 1, request)).error.code, 'revision.busy')
      assert.equal(await readFile(lock, 'utf8'), 'another owner')
      await unlink(lock)
      const result = (await run(apply, 0, preview.requests)).value
      assert.equal(result.nextRevision, preview.nextRevision)
      assert.deepEqual(result.locations, preview.locations)
      assert.deepEqual(result.versions, { draft: 1, evaluation: 1, view: null, file: 1 })
      const after = await readFile(path, 'utf8')
      assert.equal(parse(after).program.compose[0].options.width, 8)
      assert.equal((await run(apply, 1, request)).error.code, 'revision.conflict')
      assert.equal(await readFile(path, 'utf8'), after)
    },
  )
test('P3-C checks the live editor revision in the file lock and preserves external changes and its unsaved source', async (t) => {
  const { dir } = await opening(t)
  const env = localEnvironment(dir),
    store = env.documents!
  const file = 'copy.json',
    initial = JSON.stringify(armorSource())
  await store.commit(file, null, initial)
  const revision = store.revision(initial),
    scope = { id: file, generation: 1 }
  const doc = value(openModelDocument(armorSource(), { scope, fileRevision: revision }))
  t.after(() => doc.dispose())
  const apply = () => {
    const { model } = doc.read()
    const change = proposeModelEdit(model.plan, scope, inspectModelArguments(model)[0], 8, revision)
    value(value(doc.stage(change)).complete())
  }
  const save = (rev: number, interfere = () => {}) =>
    doc.save(rev, revision, async (source, guard) => {
      const next = JSON.stringify(source)
      await store.commit(file, revision, next, () => {
        interfere()
        guard()
      })
      return store.revision(next)
    })
  assert.equal(problem(await save(0, apply)).code, 'model.stale')
  assert.equal(await env.read(file), initial)
  const foreign = JSON.stringify(armorSource('edited', 9))
  await store.commit(file, revision, foreign)
  assert.equal(problem(await save(1)).code, 'revision.conflict')
  assert.equal(doc.read().file?.revision, revision)
  assert.equal(doc.read().model.plan.revision, 1)
  assert.equal(await env.read(file), foreign)
  assert.deepEqual(
    (await readdir(dir)).filter((x) => x.startsWith('.everlight-') || x.endsWith('.everlight.lock')),
    [],
  )
})
test('P4-A both source validation and model inspection resolve workshop 3 only when pinned', async (t) => {
  const { dir, run } = await opening(t)
  const file = 'volume.json',
    source = armorSource('query')
  const data = {
    ...source,
    library: 'workshop@3',
    program: {
      version: 1,
      compose: [
        { use: 'distance.sphere@1', options: { id: 'ball', center: [0, 0, 0], radius: 1 } },
        {
          use: 'volume.sample@1',
          options: {
            id: 'grid',
            input: 'ball',
            origin: [-1.5, -1.5, -1.5],
            spacing: 0.5,
            count: [7, 7, 7],
            edge: 'reject',
          },
        },
        { use: 'volume.surface@1', options: { id: 'fruit', input: 'grid', method: 'tetra6', iso: 0 } },
      ],
    },
    outputs: ['fruit'],
  }
  await writeFile(join(dir, file), JSON.stringify(data))
  const validated = (await run(['validate', 'source', '-f', file])).value
  const inspected = (await run(['inspect', 'model', '-f', file])).value
  assert.deepEqual(validated.model, inspected.model)
  assert.deepEqual(inspected.arguments.find((x: { field: string }) => x.field === 'radius').affects, [
    'fruit',
  ])
  await writeFile(join(dir, file), JSON.stringify({ ...data, library: 'workshop@2' }))
  assert.equal((await run(['validate', 'source', '-f', file], 1)).error.code, 'schema.invalid')
})

test('P4-E inspection and sculpt edits require the approved versioned plant assets', async (t) => {
  const { dir, run } = await opening(t)
  const file = 'plant.json'
  const assets = 'assets.json'
  const before = JSON.stringify(plantSource(undefined, 8))
  await writeFile(join(dir, file), before)
  await writeFile(join(dir, assets), JSON.stringify(plantAssets(8)))
  const flags = ['-f', file, '--assets', assets]
  assert.equal((await run(['inspect', 'model', '-f', file], 1)).error.code, 'model.missingAsset')
  const info = (await run(['inspect', 'model', ...flags, '--part', 'movingLeaf'])).value
  assert.equal(info.model.parts[1].volume, null)
  const preview = (
    await run([
      'edit',
      'model',
      ...flags,
      '--call',
      'sculpted',
      '--field',
      'delta',
      '--value',
      '[0.02,0,0]',
      '--dry-run',
    ])
  ).value
  assert.deepEqual(preview.requests[0].affects, ['movingStem'])
  assert.deepEqual(preview.requests[0].before, [0.04, 0, 0])
  assert.equal(await readFile(join(dir, file), 'utf8'), before)
})
