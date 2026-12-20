import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { stringify } from 'yaml'
import { languageTools } from '../../../src/engine/language/index.js'
import {
  compileSchemas,
  removeSchema,
  replaceSchema,
  schemaAlias,
  schemaSet,
  useSchema,
} from '../../../src/engine/schemas/index.js'
import { createRegistry, execute, unwrap } from '../src/index.js'
import { parseArgv } from '../src/argv.js'
import { project } from './sessions.js'
import { cli, root } from './process.js'

const forms = schemaSet(
  'Harbor',
  schemaAlias('spark', useSchema('emission')),
  useSchema('music', 'music'),
)
const plan = compileSchemas(forms)
const editor = languageTools({ schemas: plan })
const book = 'pier.schemaSet.yaml'
const hints = ['--schemas', book]
test('select the project validator for completion and diagnostics without publishing the in-progress text', async (t) => {
  const { dir, call } = await project(t)
  const original = stringify(forms)
  const table = join(dir, book)
  await writeFile(table, original)
  for (const format of ['json', 'yaml'] as const) {
    const name = 'dock.spark.' + format
    const draft = join(dir, name)
    const text = '{}'
    await writeFile(draft, text)
    const input = { format, name, text }
    const suggestion = call([
      'complete',
      'source',
      '-f',
      name,
      '--offset',
      '1',
      ...hints,
      '--read-only',
    ]).value
    assert.deepEqual(suggestion, unwrap(editor.complete(input, 1)))
    assert.deepEqual(
      suggestion.map((item: { label: string }) => item.label),
      ['space', 'position', 'normal', 'seed'],
    )
    const list = call(['diagnose', 'source', '-f', name, '--schemas', '-'], 0, original).value
    assert.deepEqual(list, { valid: false, diagnostics: editor.diagnostics(input) })
    assert.deepEqual(list.diagnostics[0].path, ['space'])
    assert.equal(await readFile(draft, 'utf8'), text)
    const emission = await readFile(root + 'packages/cli/examples/deck.emission.json', 'utf8')
    await writeFile(draft, emission)
    assert.equal(call(['diagnose', 'source', '-f', name, ...hints]).value.valid, true)
    assert.equal(call(['diagnose', 'source', '-f', name]).value.valid, false)
    const music = JSON.stringify({
      kind: 'music',
      id: 'Port',
      version: 1,
      parts: [{ kind: 'stem', id: 'bay' }],
    })
    await writeFile(draft, music)
    assert.equal(call(['diagnose', 'source', '-f', name, ...hints]).value.valid, true)
  }
  assert.equal(await readFile(table, 'utf8'), original)
})
test('scope bindings per call, cache one document per operation and reject invalid catalogs with their own ranges', async () => {
  const registry = createRegistry()
  const source = 'dock.spark.json'
  const args = ['complete', 'source', '-f', source, '--offset', '1', ...hints]
  const cmd = parseArgv(args, registry, 'complete').command
  const two = schemaSet('Other', schemaAlias('spark', useSchema('music')))
  const host = (catalog: unknown) => ({
    project: '.',
    permissions: ['read', 'filesystem'] as const,
    read: async (file: string) => (file === book ? stringify(catalog) : '{}'),
  })
  const [left, right] = await Promise.all([
    execute(cmd, host(forms), registry),
    execute(cmd, host(two), registry),
  ])
  assert.ok(left.ok && right.ok)
  assert.deepEqual(left.value, unwrap(editor.complete({ format: 'json', name: source, text: '{}' }, 1)))
  assert.notDeepEqual(left.value, right.value)
  const invalid = await execute(cmd, host(schemaSet('Unsafe', useSchema('missing'))), registry)
  assert.ok(!invalid.ok)
  assert.equal(invalid.error.code, 'schemas.binding')
  assert.equal(invalid.locations?.[0].file, book)
  assert.deepEqual(invalid.locations?.[0].source, ['parts', 0, 'key'])
  let reads = 0
  const same = parseArgv(['diagnose', 'source', '-f', book, ...hints], registry, 'shared').command
  const report = await execute(
    same,
    {
      ...host(forms),
      read: async () => {
        reads++
        return stringify(schemaSet('Forms', useSchema('schemaSet', 'schemaSet')))
      },
    },
    registry,
  )
  assert.ok(report.ok)
  assert.deepEqual(report.value, { valid: true, diagnostics: [] })
  assert.equal(reads, 1)
  const conflict = cli(['diagnose', 'source', '--stdin', '--schemas', '-'], 1, '{}')
  assert.equal(conflict.error.code, 'input.conflict')
})
test('definition lookup binds replacements to the previous declaration independently of the selected document type', () => {
  const ref = schemaAlias('tune', useSchema('music'))
  const edited = schemaSet(
    'Deck',
    ref,
    replaceSchema(schemaAlias('tune', useSchema('soundtrack'))),
    removeSchema('tune'),
  )
  for (const format of ['json', 'yaml'] as const) {
    const text =
      format === 'json'
        ? JSON.stringify(edited)
        : '\ufeff# 🚢 배\r\n' + stringify(edited).replaceAll('\n', '\r\n')
    const offset = text.lastIndexOf('tune') + 1
    const found = cli(['resolve', 'source', '--stdin', '--offset', String(offset)], 0, text).value
    assert.deepEqual(found, unwrap(editor.definitions({ text, format, name: '-' }, offset)))
    assert.deepEqual(found[0].path, ['parts', 1, 'entry', 'id'])
    assert.match(text.slice(found[0].start, found[0].end), /tune/)
  }
})
