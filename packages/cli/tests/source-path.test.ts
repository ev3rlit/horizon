import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { parse } from 'yaml'
import { declarationSource } from '../../../src/engine/authoring.js'
import { compileGame, type Output } from '../../../src/engine/composition/index.js'
import { languageTools } from '../../../src/engine/language/index.js'
import { createRegistry, execute, unwrap } from '../src/index.js'
import { parseArgv } from '../src/argv.js'
import { cli, processRun, root } from './process.js'

const json = JSON.stringify
const file = 'packages/cli/examples/bakery.game.yaml'
const replay = 'packages/cli/examples/bakery.replay.json'
const raw = readFileSync(root + file, 'utf8')
const orders = JSON.parse(readFileSync(root + replay, 'utf8'))
const yaml = '\uFEFF# 🥖 제빵\r\n' + raw.replaceAll('\n', '\r\n')
const encoded = json(parse(raw)).replaceAll('"available"', '"avail\\u0061ble"')
const rule = ['entities', 0, 'rules', 0, 'effects', 0]
const field = [...rule, 'handlers', 0, 'effects', 0, 'value', 'right', 'left', 'id']
const decision = [...rule, 'handlers', 0, 'code']
const checks = [0, 2].map((i) => [...rule, 'effects', 0, 'effects', 0, 'effects', i])
const path = (parts: (string | number)[]) => ['--path', json(parts)]
const registry = createRegistry()
const service = (args: string[], text: string) => {
  let reads = 0
  return execute(
    parseArgv([...args, '--stdin'], registry, 'paths').command,
    {
      project: '.',
      permissions: ['read', 'filesystem'],
      read: async () => assert.fail('disk'),
      stdin: async () => {
        assert.equal(++reads, 1)
        return text
      },
    },
    registry,
  )
}
test('follow a handler code and a reported name to all authored checks, then inspect the exact token', async () => {
  for (const [text, format] of [
    [yaml, 'yaml'],
    [encoded, 'json'],
  ] as const) {
    const document = { text, format, name: '-' }
    const source = declarationSource(text, format, '-')
    for (const ref of [field, decision]) {
      const at = unwrap(source.span(ref)).start.offset
      const targets = unwrap(languageTools().definitions(document, at + 1))
      assert.deepEqual(
        targets.map((t) => t.path),
        checks.map((p) => [...p, ...(ref === field ? ['details', 0, 'id'] : ['code'])]),
      )
      const args = ['resolve', 'source', ...path(ref)]
      const response = await service(args, text)
      assert.ok(response.ok, json(response))
      assert.deepEqual(response.value, targets)
      for (const target of targets) {
        const span = unwrap(source.span(target.path))
        const found = await service(['inspect', 'source', ...path(target.path)], text)
        assert.ok(found.ok, json(found))
        assert.deepEqual(found.value, { ...span, text: text.slice(target.start, target.end) })
        const value = await service(['export', 'source', ...path(target.path)], text)
        assert.ok(value.ok)
        assert.equal(value.value, ref === field ? 'available' : 'bakery.short')
      }
    }
    const result = cli(['resolve', 'source', '--stdin', ...path(field)], 0, text)
    assert.equal(result.value.length, 2)
    assert.equal(parse(text.slice(result.value[0].start, result.value[0].end)), 'available')
  }
})

test('the typed path is exact and never silently selects a parent, a sibling or a prototype', async () => {
  for (const value of [0, false, null, '', [], { x: true }]) {
    const result = await service(
      ['export', 'source', ...path(['a.b', '0', 0])],
      json({ 'a.b': { '0': [value] } }),
    )
    assert.ok(result.ok, json(result))
    assert.deepEqual(result.value, value)
  }
  for (const parts of [['rows', '0'], ['rows', 1], ['0', 0], ['constructor'], ['rows', 'length']]) {
    const result = await service(['inspect', 'source', ...path(parts)], 'rows: [foo]\n"0": {"0": 1}')
    assert.ok(!result.ok)
    assert.equal(result.error.code, 'source.missing')
    assert.deepEqual(result.error.path, parts)
  }
  for (const p of [[], rule, [...rule, 'effects'], ['version']]) {
    const response = await service(['resolve', 'source', ...path(p)], yaml)
    assert.ok(response.ok, json(response))
    assert.deepEqual(response.value, [])
  }
  const bad = cli(['inspect', 'source', '--stdin', ...path([])], 1, '{"id":0,"id":1}')
  assert.equal(bad.error.code, 'input.syntax')
  assert.equal(bad.locations[0].match, 'syntax')
  const resolve = ['resolve', 'source', '-f', 'never.json']
  assert.equal(cli(resolve, 1).error.code, 'input.required')
  assert.equal(cli([...resolve, ...path([]), '--offset', '0'], 1).error.code, 'input.conflict')
  assert.equal(cli([...resolve, ...path([-1])], 1).error.code, 'schema.invalid')
  assert.equal(cli([...resolve, '--path', '["bad",]'], 1).error.code, 'input.syntax')
})

test('pass an authored condition to another command and replay both ingredient shortages before a successful batch', () => {
  const exported = processRun([
    'export',
    'source',
    '-f',
    file,
    ...path([...checks[1], 'condition']),
    '--pass-through',
  ])
  assert.equal(exported.status, 0, exported.stderr)
  assert.equal(exported.stderr, '')
  const check = cli(['validate', 'predicate', '--stdin'], 0, exported.stdout)
  assert.equal(check.value.valid, true)
  const observed: Output[] = []
  const run = compileGame(parse(raw)).create({ inputs: orders, onEmit: (e) => observed.push(e) })
  try {
    run.advanceTo(0.5)
    const frame = cli(['simulate', 'game', '-f', file, '--replay', replay, '--at', '500ms']).value
    assert.deepEqual(frame.outputs, observed)
    assert.deepEqual(frame.state, run.inspect())
    assert.deepEqual(
      observed.map((x) => [x.name, x.value]),
      [
        ['missing', 2],
        ['missing', 1],
        ['baked', 2],
      ],
    )
    assert.deepEqual(frame.state.values, { 'Bakery.flour': 2, 'Bakery.starter': 0 })
  } finally {
    run.dispose()
  }
})
