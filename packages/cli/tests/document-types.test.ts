import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { stringify } from 'yaml'
import {
  compileSchemas,
  removeSchema,
  replaceSchema,
  schemaAlias,
  schemaSet,
  useSchema,
} from '../../../src/engine/schemas/index.js'
import { declarationSource } from '../../../src/engine/authoring.js'
import { createRegistry, execute, unwrap } from '../src/index.js'
import { parseArgv } from '../src/argv.js'
import { cli, processRun } from './process.js'
import { project } from './sessions.js'

const forms = schemaSet(
  'Regatta',
  schemaSet('Ship', schemaAlias('orders', useSchema('game')), useSchema('domain', 'domain')),
  replaceSchema(schemaAlias('orders', useSchema('replay'))),
  removeSchema('domain'),
  useSchema('music', 'music'),
)
const plan = compileSchemas(forms)
const file = 'regatta.schemaSet.yaml'
const script = [{ event: 'launch', at: 1, entity: 'Skiff' }]
const validate = ['validate', 'document-type', '-f', file]
test('resolve the exact active declaration after nested replacements in both source formats', async (t) => {
  const { dir, call } = await project(t)
  for (const format of ['json', 'yaml'] as const) {
    const name = 'regatta.schemaSet.' + format
    const data =
      format === 'yaml'
        ? '\ufeff# 🛶 배\r\n' + stringify(forms).replaceAll('\n', '\r\n')
        : JSON.stringify(forms, null, 2)
    await writeFile(join(dir, name), data)
    const doc = declarationSource(data, format, name)
    for (const entry of plan.entries) {
      const source = unwrap(doc.span(entry.source))
      const report = call(['resolve', 'document-type', entry.id, '-f', name]).value
      assert.deepEqual(report, { ...entry, source })
      assert.match(data.slice(source.start.offset, source.end.offset), new RegExp(entry.key))
    }
    assert.equal(
      call(['resolve', 'document-type', 'domain', '-f', name], 1).error.code,
      'schemas.unknown',
    )
  }
})
test('validate a declaration by tag, filename or an explicit entry and retain the original data for the next step', async (t) => {
  const { dir, call, flags } = await project(t)
  await writeFile(join(dir, file), stringify(forms))
  const target = join(dir, 'day.orders.yaml')
  const text = stringify(script)
  await writeFile(target, text)
  const result = call([...validate, '--input', 'day.orders.yaml']).value
  assert.deepEqual(result, { valid: true, id: 'orders', key: 'replay' })
  const tagged = { kind: 'music', version: 1, id: 'Sail', parts: [] }
  await writeFile(target, stringify(tagged))
  assert.deepEqual(call([...validate, '--input', 'day.orders.yaml']).value, {
    valid: true,
    id: 'music',
    key: 'music',
  })
  const out = processRun([...validate, 'orders', '--input', '-', '--pass-through', ...flags], text)
  assert.equal(out.status, 0, out.stderr)
  assert.deepEqual(JSON.parse(out.stdout), script)
  assert.equal(await readFile(target, 'utf8'), stringify(tagged))
  assert.equal(cli(['validate', 'document-type', 'replay', '--input', '-'], 0, text).value.key, 'replay')
  assert.equal(call([...validate, '--input', '-'], 1, text).error.code, 'document-type.unmatched')
  assert.equal(call([...validate, 'domain', '--input', '-'], 1, text).error.code, 'schemas.unknown')
  assert.equal(
    call([...validate, 'orders', '--input', 'day.orders.yaml'], 1).error.code,
    'schema.invalid',
  )
})
test('structural validation leaves linking to the domain command and forwards no defaults or results', () => {
  const data = schemaSet('Broken', useSchema('unregistered'))
  const payload = stringify(data)
  const raw = processRun(['validate', 'document-type', '--input', '-', '--pass-through'], payload)
  assert.equal(raw.status, 0, raw.stderr)
  assert.deepEqual(JSON.parse(raw.stdout), data)
  const fail = cli(['validate', 'schema-set', '--stdin'], 1, raw.stdout)
  assert.equal(fail.error.code, 'schemas.binding')
  assert.deepEqual(fail.error.path, ['parts', 0, 'key'])
})
test('a rejected operand is attributed to that file and unsupported types fail before opening it', async (t) => {
  const { dir, call } = await project(t)
  await writeFile(join(dir, file), stringify(forms))
  const invalid = '- event: sail\n  at: -2\n'
  await writeFile(join(dir, 'log.orders.yaml'), invalid)
  const fail = call([...validate, '--input', 'log.orders.yaml'], 1)
  assert.equal(fail.error.code, 'schema.invalid')
  assert.equal(fail.locations[0].file, 'log.orders.yaml')
  assert.deepEqual(fail.locations[0].source, [0, 'at'])
  const registry = createRegistry()
  const reads: string[] = []
  const command = parseArgv(
    [...validate, 'missing', '--input', 'not-read.json'],
    registry,
    'validate',
  ).command
  const host = {
    project: '.',
    permissions: ['read', 'filesystem'] as const,
    async read(path: string) {
      reads.push(path)
      return stringify(forms)
    },
  }
  const denied = await execute(command, host, registry)
  assert.ok(!denied.ok)
  assert.equal(denied.error.code, 'schemas.unknown')
  assert.deepEqual(reads, [file])
  const shared = await execute({ ...command, arguments: { file: '-', input: '-' } }, host, registry)
  assert.ok(!shared.ok)
  assert.equal(shared.error.code, 'input.conflict')
  assert.deepEqual(reads, [file])
})
