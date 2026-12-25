import assert from 'node:assert/strict'
import test from 'node:test'
import { stringify } from 'yaml'
import { inventoryDocument } from '../examples/reactive-context/workbench'
import { binding } from '../examples/reactive-context/declaration'
import { set } from '../packages/engine/src/context'
import { openContextTools } from '../packages/engine/src/context-tools'
import { languageTools } from '../packages/engine/src/language'

for (const format of ['json', 'yaml'] as const) {
  test(format + ' · source diagnostics and completion use the published context contracts', () => {
    const host = openContextTools(inventoryDocument)
    const request = { action: 'inspect' as const, scope: 'play', key: 'locale.language' }
    const samples = {
      context: inventoryDocument,
      contextProgram: inventoryDocument.program,
      contextRequest: request,
      contextReport: host.run(request),
      contextProfile: { kind: 'everlight.contextProfile', version: 1, values: { 'ui.textScale': 1.25 } },
      screenBindings: binding,
      translationCatalog: inventoryDocument.catalog,
      translations: host.run({ action: 'export', locale: 'en-US' }).sheet,
      contextReplication: {
        entity: 'Match',
        event: 'configure',
        fields: [{ key: 'game.difficulty', component: 'difficulty' }],
      },
      contextSchedule: [{ tick: 1_000_000, changes: [set('game.difficulty', 2)] }],
    }
    host.dispose()
    const editor = languageTools()
    const document = (id: string, data: unknown) => ({
      name: 'file:///work/인벤토리.' + id + '.' + format,
      format,
      text: format === 'json' ? JSON.stringify(data) : stringify(data, { aliasDuplicateObjects: false }),
    })
    for (const [id, sample] of Object.entries(samples)) {
      assert.deepEqual(editor.diagnostics(document(id, sample)), [], id)
    }
    for (const [id, properties] of [
      ['context', ['version', 'revision', 'program', 'scopes', 'catalog', 'fallback', 'display']],
      ['translations', ['version', 'package', 'locale', 'revision', 'rows']],
    ] as const) {
      const result = editor.complete({ ...document(id, {}), text: '{}' }, 1)
      assert(result.ok)
      assert.deepEqual(result.value.map((item) => item.label).sort(), [...properties].sort())
    }
    const invalid = structuredClone(inventoryDocument)
    Object.assign(invalid.program.inputs[0], { type: 'script' })
    const source = document('context', invalid)
    const issues = editor.diagnostics(source)
    assert.equal(issues.length, 1)
    const [issue] = issues
    assert.equal(issue.code, 'schema.invalid')
    assert.deepEqual(issue.path, ['program', 'inputs', 0, 'type'])
    assert.equal(issue.match, 'exact')
    assert.equal(
      source.text.slice(issue.start.offset, issue.end.offset),
      format === 'json' ? '"script"' : 'script',
    )
  })
}
