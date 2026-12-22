import { test } from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { writeFile, readFile } from 'node:fs/promises'
import { stringify } from 'yaml'
import { inventoryDocument } from '../../../examples/reactive-context/workbench.js'
import { openContextTools } from '../../../src/engine/context-tools/index.js'
import { cli, processRun } from './process.js'
import { project } from './sessions.js'

const json = JSON.stringify(inventoryDocument)
const context = ['context', 'locale.language', '--scope', 'previewJa']
test('the real CLI agrees with SDK decisions and never changes a source or running session', async (t) => {
  const { dir, call, flags, create, content } = await project(t)
  const file = join(dir, 'inspector.json')
  await writeFile(file, json)
  call(create)
  const playing = await content()
  const tools = openContextTools(inventoryDocument)
  assert.equal(call(['get', 'context']).value.contexts[0].mode, 'headless')
  const source = ['-f', 'inspector.json', '--read-only']
  assert.deepEqual(call(['list', 'context', ...source]).value, tools.run({ action: 'list' }))
  assert.deepEqual(
    call(['inspect', ...context, ...source]).value,
    tools.run({ action: 'inspect', key: 'locale.language', scope: 'previewJa' }),
  )
  assert.deepEqual(
    call(['trace', 'context', 'inventory.remaining', '--scope', 'previewJa', ...source]).value,
    tools.run({ action: 'trace', scope: 'previewJa', key: 'inventory.remaining' }),
  )
  assert.equal(
    call(['trace', 'context', 'subtitle', '--scope', 'previewJa', ...source]).value.node.message.locale,
    'ja-JP',
  )
  const override = ['override', ...context, ...source, '--base', '1', '--value', '"en-US"']
  assert.deepEqual(
    call(override).value,
    tools.run({
      action: 'override',
      scope: 'previewJa',
      key: 'locale.language',
      value: 'en-US',
      base: 1,
    }),
  )
  const result = processRun([...override, ...flags, '--pass-through'])
  assert.equal(result.status, 0, result.stderr)
  assert.deepEqual(JSON.parse(result.stdout), tools.document())
  const restored = cli(['inherit', ...context, '--base', '2', '--stdin'], 0, result.stdout)
  assert.deepEqual(
    restored.value,
    tools.run({ action: 'inherit', scope: 'previewJa', key: 'locale.language', base: 2 }),
  )
  const denied = call(
    [
      'override',
      'context',
      'ui.textScale',
      '--scope',
      'previewJa',
      '--base',
      '1',
      '--value',
      '9',
      ...source,
    ],
    1,
  )
  assert.equal(denied.error.code, 'context.range')
  assert.deepEqual(denied.error.path, ['changes', 0, 'value'])
  assert.equal(call(['inherit', ...context, ...source, '--base', '2'], 1).error.code, 'context.revision')
  assert.equal(
    call(['inherit', 'context', 'ui.theme', '--scope', 'play', '--base', '1', ...source], 1).error.code,
    'context.previewOnly',
  )
  assert.equal(await readFile(file, 'utf8'), json)
  assert.equal(await content(), playing)
  tools.dispose()
})
test('previewing a batch and moving a reviewed sheet through CLI streams checks every row', async (t) => {
  const { dir, call, flags } = await project(t)
  const yaml = stringify(inventoryDocument, { aliasDuplicateObjects: false })
  await writeFile(join(dir, 'inspector.yaml'), yaml)
  const source = ['-f', 'inspector.yaml']
  const preview = call(['preview', 'context', ...source])
  assert.equal(preview.value.views[0].values['item.name'], '철검')
  const patch = [
    { kind: 'set', key: 'locale.language', value: 'en-US' },
    { kind: 'set', key: 'ui.textScale', value: 1.5 },
  ]
  const batch = call([
    'apply',
    'context',
    '--scope',
    'previewJa',
    '--base',
    '1',
    '--changes',
    JSON.stringify(patch),
    ...source,
  ])
  assert.equal(batch.value.views[2].values['ui.size'], 24)
  assert.equal(
    call(['validate', 'localization', ...source, '--locale', 'en-US']).value.coverage.approved,
    5,
  )
  const sheet = processRun([
    'export',
    'localization',
    ...source,
    '--locale',
    'en-US',
    ...flags,
    '--pass-through',
  ])
  assert.equal(sheet.status, 0, sheet.stderr)
  const data = JSON.parse(sheet.stdout)
  data.rows[0].translation = 'Blade'
  const args = ['import', 'localization', ...source, '--base', '1', '--sheet', '-']
  const input = JSON.stringify(data)
  assert.equal(call(args, 0, input).value.views[1].values['item.name'], 'Blade')
  const restored = processRun([...args, ...flags, '--pass-through'], input)
  assert.equal(restored.status, 0, restored.stderr)
  assert.equal(
    cli(['preview', 'context', '--stdin'], 0, restored.stdout).value.views[1].values['item.name'],
    'Blade',
  )
  const repeated = call(args, 1, JSON.stringify({ ...data, rows: [...data.rows, data.rows[0]] }))
  assert.equal(repeated.error.code, 'localization.duplicate')
  assert.deepEqual(repeated.error.path, ['rows', data.rows.length, 'id'])
  assert.equal(await readFile(join(dir, 'inspector.yaml'), 'utf8'), yaml)
})
