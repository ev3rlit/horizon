import assert from 'node:assert/strict'
import test from 'node:test'
import { stringify } from 'yaml'
import workspace from '../../../docs/features/spatial-editor/boreal.workspace.json' with { type: 'json' }
import { plantAssets, plantSource } from '../../../examples/procedural-modeling/p4-plant'
import { armorSource } from '../../../examples/procedural-modeling/armor'
import world from '../../../examples/studio/worlds/01-boreal.json' with { type: 'json' }
import { disc, model, openModelDocument, modelWorkshop } from '../../engine/src/modeling/index'
import { EngineFault } from '../../engine/src/result'
import { reviewer } from '../../engine/src/review'
import { defineWorld } from '../../engine/src/world'
import { decode, readModelAssets } from '../src/host/source'
import { inspectDeclaration } from '../src/model/declaration'
import { Editor } from '../src/model/editor'
import { defineWorkspace } from '../src/model/workspace'
import { problems } from '../src/panels/problems'

function setup() {
  const editor = new Editor(defineWorkspace(workspace), defineWorld(world), async () =>
    assert.fail('unexpected install'),
  )
  const tool = editor.addTool('declaration')
  assert.ok(tool.ok)
  return { editor, id: tool.value }
}
const ring = (innerRadius: number) => model(disc({ radius: 1, innerRadius }))
for (const format of ['json', 'yaml'] as const) {
  const encode = (data: unknown) =>
    (format === 'json' ? JSON.stringify(data, null, 2) : stringify(data)).replaceAll('\n', '\r\n')
  test(
    'P0-C ' + format + ' open, declaration and problems select the same numeric token as SDK',
    async () => {
      const { editor, id } = setup()
      const input = armorSource('query', -1)
      input.program.compose.reverse()
      for (const [data, path, token] of [
        [ring(1), ['parts', 0, 'innerRadius'], '1'],
        [input, ['program', 'compose', 3, 'options', 'width'], '-1'],
      ] as const) {
        const text = encode(data)
        const name = 'model.' + format
        const sdk = reviewer().validate({ name, text, format })
        assert.ok(!sdk.ok)
        const [location] = sdk.locations
        assert.deepEqual(sdk.error.path, path)
        if (token === '1') assert.equal(sdk.error.code, 'model.radius')
        editor.text(id, format, text)
        const tab = inspectDeclaration(editor.game, editor.sources.get(id)!)
        assert.ok(tab.model)
        assert.deepEqual(tab.error, sdk.error)
        assert.deepEqual(tab.where?.start, location.start)
        assert.deepEqual(tab.where?.end, location.end)
        const [problem] = problems(editor)
        assert.deepEqual(problem.error, sdk.error)
        assert.equal(problem.field, '모델 선언')
        assert.ok(problem.range)
        assert.equal(text.replaceAll('\r\n', '\n').slice(...problem.range), token)
        const commit = await editor.commitText(id)
        assert.ok(!commit.ok)
        assert.deepEqual(commit.error, sdk.error)
        await assert.rejects(decode(new File([text], name), 'world'), (error) => {
          assert.ok(error instanceof EngineFault)
          assert.equal(error.data.code, sdk.error.code)
          assert.deepEqual(error.data.path, path)
          assert.ok(error.message.includes(location.start.line + '행 ' + location.start.column + '열'))
          return true
        })
      }
    },
  )
  test(
    'P0-C ' + format + ' valid models can be checked without replacing or saving over the world',
    async () => {
      const { editor, id } = setup()
      const before = editor.game
      for (const data of [ring(0), armorSource('query')]) {
        const text = encode(data)
        editor.text(id, format, text)
        const tab = inspectDeclaration(editor.game, editor.sources.get(id)!)
        assert.ok(tab.model && !tab.error)
        assert.deepEqual(problems(editor), [])
        const commit = await editor.commitText(id)
        assert.ok(!commit.ok)
        assert.equal(commit.error.code, 'editor.modelSource')
        const save = await editor.saveInputs(async () => assert.fail('unexpected write'))
        assert.ok(!save.ok)
        assert.equal(save.error.code, 'editor.modelSource')
        assert.equal(editor.game, before)
        assert.equal(editor.sources.get(id)?.text, text)
      }
    },
  )
}

test('P4-E authorizes a separate local bundle for the inspector while keeping the world and source isolated', async () => {
  const { editor, id } = setup()
  const before = editor.game
  const text = JSON.stringify(plantSource(undefined, 8))
  editor.text(id, 'json', text)
  const tab = inspectDeclaration(editor.game, editor.sources.get(id)!)
  assert.equal(tab.error?.code, 'model.missingAsset')
  assert.ok(tab.editable)
  await assert.rejects(readModelAssets(new File(['{}'], 'invalid.json')), /에셋/)
  const approved = plantAssets(8)
  const assets = await readModelAssets(new File([JSON.stringify(approved)], 'plant.json'))
  const options = { scope: { id, generation: 1 }, definitions: modelWorkshop(tab.editable), assets }
  const result = openModelDocument(tab.editable, options)
  assert.ok(result.ok)
  try {
    assert.deepEqual(
      result.value.read().model.parts.map((part) => part.id),
      ['movingStem', 'movingLeaf', 'movingFruit'],
    )
    assert.equal(JSON.stringify(result.value.read().model.plan.source).includes('vertexKeys'), false)
  } finally {
    result.value.dispose()
  }
  const stale = await readModelAssets(
    new File([stringify({ shapes: { stemShape: { version: '0' } } })], 'old.yaml'),
  )
  const rejected = openModelDocument(tab.editable, { ...options, assets: stale })
  assert.ok(!rejected.ok)
  assert.equal(rejected.error.code, 'model.assetVersion')
  assert.ok(!(await editor.commitText(id)).ok)
  assert.equal(editor.game, before)
  assert.equal(editor.sources.get(id)?.text, text)
})
