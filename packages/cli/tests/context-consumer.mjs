import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

export async function verifyContexts({ dir, cli, execute, bin }) {
  const sample = 'node_modules/@everlight/cli/examples/forge.context.json'
  const source = ['-f', sample]
  const contents = await readFile(join(dir, sample), 'utf8')
  const scope = ['--scope', 'previewJa']
  const original = cli(['preview', 'context', ...source]).value
  assert.deepEqual(
    original.views.map((view) => view.values['inventory.remaining']),
    ['남은 아이템 2개', '2 items left', '残り2個'],
  )
  const override = [
    'override',
    'context',
    'locale.language',
    ...scope,
    '--base',
    '1',
    '--value',
    '"en-US"',
    ...source,
  ]
  const changed = cli(override).value
  assert.equal(changed.revision, 2)
  assert.deepEqual(
    changed.affected.map((item) => item.id),
    ['previewJa'],
  )
  assert.equal(changed.views[2].values['item.name'], 'Iron Sword')
  const document = execute(bin, [...override, '--pass-through'])
  const restored = cli(
    ['inherit', 'context', 'locale.language', ...scope, '--base', '2', '--stdin'],
    0,
    document,
  )
  assert.equal(restored.value.node.provider, 'project')
  assert.equal(restored.value.node.value, 'ko-KR')
  const rejected = cli(
    ['override', 'context', 'ui.textScale', ...scope, '--value', '9', '--base', '1', ...source],
    1,
  )
  assert.equal(rejected.error.code, 'context.range')
  assert.deepEqual(rejected.error.path, ['changes', 0, 'value'])
  const sheet = JSON.parse(
    execute(bin, ['export', 'localization', '--locale', 'en-US', ...source, '--pass-through']),
  )
  sheet.rows = sheet.rows.filter((row) => row.object === 'iron_sword' && row.field === 'name')
  assert.equal(sheet.rows.length, 1)
  sheet.rows[0].translation = 'Blade'
  const translated = cli(
    ['import', 'localization', '--base', '1', '--sheet', '-', ...source],
    0,
    JSON.stringify(sheet),
  )
  assert.equal(translated.value.views[1].values['item.name'], 'Blade')
  assert.equal(await readFile(join(dir, sample), 'utf8'), contents)
  console.log('Verified installed context preview, inheritance, rejection and translation round trip')
}
