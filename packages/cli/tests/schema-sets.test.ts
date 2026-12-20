import assert from 'node:assert/strict'
import test from 'node:test'
import { join } from 'node:path'
import { writeFile } from 'node:fs/promises'
import { stringify } from 'yaml'
import {
  compileSchemas,
  compileSchemasResult,
  inspectSchemas,
  removeSchema,
  replaceSchema,
  schemaAlias,
  schemaSet,
  standardSchemas,
  useSchema,
} from '../../../src/engine/schemas/index.js'
import { inspector, readout, valueAt } from '../../../src/engine/inspection/index.js'
import { createRegistry, execute, unwrap } from '../src/index.js'
import { parseArgv } from '../src/argv.js'
import { cli, processRun } from './process.js'
import { project } from './sessions.js'

const deck = schemaSet(
  'Deck',
  standardSchemas.ir,
  removeSchema('emission'),
  schemaAlias('arrangement', useSchema('music')),
)
const catalog = compileSchemas(deck)
const source = stringify(deck)
function reference(...args: string[]) {
  const p = processRun(args, '', ['--import', 'tsx', 'scripts/inspect-game.ts'])
  assert.equal(p.status, 0, p.stderr || p.stdout)
  return JSON.parse(p.stdout)
}
test('export every installed validator with read permission alone and without opening any files', async () => {
  assert.deepEqual(cli(['get', 'schema', 'schema-set']).value, reference('--schema=schemaSet'))
  assert.deepEqual(cli(['compile', 'schema-set']).value, reference('--schemas', '--ir'))
  assert.deepEqual(cli(['inspect', 'schema-set']).value.schemas, reference('--schemas'))
  assert.deepEqual(cli(['get', 'document-types']).value, standardSchemas.entries)
  const registry = createRegistry()
  const host = {
    project: '.',
    permissions: ['read'] as const,
    async read() {
      throw Error('unexpected read')
    },
  }
  const exportSchema = (...args: string[]) =>
    execute(parseArgv(['export', 'document-type', ...args], registry, 'export').command, host, registry)
  for (const entry of standardSchemas.entries) {
    const found = await exportSchema(entry.id)
    if (!found.ok) assert.fail(entry.id + ' ' + found.error.code)
    assert.deepEqual(found.value, unwrap(standardSchemas.json(entry.id)))
  }
  const denied = await exportSchema('arrangement', '-f', 'deck.yaml')
  assert.ok(!denied.ok)
  assert.equal(denied.error.code, 'permission.denied')
  const bad = cli(['export', 'document-type', 'arrangement'], 1)
  const missing = standardSchemas.json('arrangement')
  assert.ok(!missing.ok)
  assert.deepEqual(bad.error, missing.error)
})
test('a reusable project catalog agrees with the core inspector and preserves kind priority over a filename', async (t) => {
  const { dir, call } = await project(t)
  const name = 'deck.schemaSet.yaml'
  const file = join(dir, name)
  await writeFile(file, source)
  const form = ['schema-set', '-f', name]
  assert.deepEqual(call(['validate', ...form]).value, {
    valid: true,
    id: 'Deck',
    entries: catalog.entries.length,
    steps: catalog.steps.length,
  })
  const forwarded = processRun(['validate', 'schema-set', '--stdin', '--pass-through'], source)
  assert.equal(forwarded.status, 0, forwarded.stderr)
  assert.deepEqual(JSON.parse(forwarded.stdout), deck)
  assert.deepEqual(call(['compile', ...form]).value, reference(file, '--ir'))
  const info = call(['inspect', ...form]).value
  assert.deepEqual({ ok: true, ...info }, reference(file))
  assert.deepEqual(info.schemas, inspectSchemas(catalog))
  const display = stringify(inspector('Summary', readout('name', '모음', valueAt('id'))))
  const displayFile = join(dir, 'name.inspector.yaml')
  await writeFile(displayFile, display)
  assert.deepEqual(
    { ok: true, ...call(['inspect', ...form, '--inspector', '-'], 0, display).value },
    reference(file, '--inspector=' + displayFile),
  )
  const use = ['-f', name, '--read-only']
  const selected = call(['get', 'document-type', 'arrangement', ...use]).value
  assert.deepEqual(selected, catalog.match(undefined, 'song.arrangement.json'))
  assert.deepEqual(
    call(['export', 'document-type', 'arrangement', ...use]).value,
    reference(file, '--schema=arrangement'),
  )
  const select = ['query', 'document-type', ...use]
  for (const [tag, filename] of [
    ['music', 'notes.game.json'],
    ['unknown', 'music.arrangement.yaml?x'],
    ['', 'path/to/day.arrangement.yml'],
    ['', 'bad.emission.json'],
    ['soundtrack', ''],
  ] as const) {
    const args = [
      ...select,
      ...(tag ? ['--tag', tag] : []),
      ...(filename ? ['--filename', filename] : []),
    ]
    assert.deepEqual(call(args).value, catalog.match(tag, filename) ?? null)
  }
  assert.equal(
    processRun(['complete', '--project', dir, '--', 'export', 'document-type', '-f', name, 'arr'])
      .stdout,
    'arrangement\n',
  )
  for (const verb of ['get', 'export']) {
    assert.equal(call([verb, 'document-type', 'emission', ...use], 1).error.code, 'schemas.unknown')
  }
  assert.equal(call(select, 1).error.code, 'input.required')
})
test('expanded schema edits and rejected bindings retain the source of each nested change', () => {
  const one = schemaSet('Boats', schemaAlias('day', useSchema('game')), useSchema('domain', 'domain'))
  const two = schemaSet(
    'Ships',
    one,
    replaceSchema(schemaAlias('day', useSchema('music'))),
    removeSchema('domain'),
  )
  const text = '\uFEFF# 🛶 항구\r\n' + stringify(two).replaceAll('\n', '\r\n')
  const result = cli(['explain', 'schema-set', '--stdin'], 0, text).value
  const plan = compileSchemas(two)
  assert.deepEqual(
    result.steps.map((s: { source: { source: unknown } }) => s.source.source),
    plan.steps.map((s) => s.source),
  )
  assert.deepEqual(result.steps[2].previous.source, ['parts', 0, 'parts', 0])
  assert.match(
    text.slice(result.steps[2].source.start.offset, result.steps[2].source.end.offset),
    /key: music/,
  )
  for (const invalid of [
    schemaSet('Ship', one, useSchema('day')),
    schemaSet('Ship', one, useSchema('music', 'domain')),
    schemaSet('Ship', one, useSchema('unknown')),
    schemaSet('Ship', one, removeSchema('lost')),
    schemaSet('Ship', one, replaceSchema(useSchema('unknown'))),
  ]) {
    const ref = compileSchemasResult(invalid)
    assert.ok(!ref.ok)
    const failure = cli(['validate', 'schema-set', '--stdin'], 1, stringify(invalid))
    assert.deepEqual(failure.error, ref.error)
    assert.deepEqual(failure.locations[0].source, ref.error.path)
  }
  assert.equal(cli(['inspect', 'schema-set', '--input-format', 'yaml'], 1).error.code, 'input.required')
  assert.equal(cli(['validate', 'schema-set'], 1).error.code, 'input.required')
})
