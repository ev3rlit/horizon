import assert from 'node:assert/strict'
import test from 'node:test'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { languageTools } from '../../../src/engine/language/index.js'
import { gameFeatures } from '../../../works/library.js'
import { parseArgv } from '../src/argv.js'
import { createRegistry, execute } from '../src/index.js'
import { localEnvironment } from '../src/node.js'
import { cli, processRun } from './process.js'
import { project } from './sessions.js'
const tools = languageTools({ features: gameFeatures })
test('the CLI, SDK and core replace only the selected token in UTF-16 JSON and YAML text', async (t) => {
  const { dir, flags, call } = await project(t)
  const registry = createRegistry()
  for (const [sample, format, choice] of [
    [
      '# 🏔️ 북쪽\r\nversion: 1\r\ncompose:\r\n  - use: tra|\r\n    options: {id: Scout, heat: 40, pace: 3}',
      'yaml',
      'traveller',
    ],
    [
      '{"version":1,"compose":[{"use":"tr|a","options":{"id":"Jun","heat":40,"pace":4}}]}',
      'json',
      'traveller',
    ],
    ['{"version":1,"compose":[{"use":"crosswind","options":{"co|', 'json', 'cooling'],
    ['compose: [{ use: crosswind, options: {interval: 2, | } }]', 'yaml', 'cooling'],
  ] as const) {
    const name = 'input.' + format
    const text = sample.replace('|', '')
    const offset = sample.indexOf('|')
    const expected = tools.complete({ name, text, format }, offset)
    assert.ok(expected.ok)
    await writeFile(join(dir, name), text)
    const args = ['complete', 'source', '-f', name, '--offset', String(offset)]
    const actual = call([...args, '--request-id', 'source-completion'])
    assert.deepEqual(actual.value, expected.value)
    const { command } = parseArgv([...args, ...flags], registry, 'source-completion')
    assert.deepEqual(await execute(command, localEnvironment(dir), registry), actual)
    const suggestion = expected.value.find((item) => item.label === choice)
    assert.ok(suggestion)
    const changed = text.slice(0, suggestion.start) + suggestion.text + text.slice(suggestion.end)
    if (choice === 'traveller')
      assert.equal(call(['validate', 'source', '--stdin'], 0, changed).value.valid, true)
    else assert.ok(changed.includes('cooling'))
    assert.equal(await readFile(join(dir, name), 'utf8'), text)
  }
})

test('incomplete declarations allow suggestions but never enter an active session', async (t) => {
  const { call, create, content } = await project(t)
  call(create)
  const original = await content()
  const raw = 'version: 1\ncompose:\n  - use: traveller\n    options:\n      id: Scout\n      '
  const items = call(['complete', 'declaration', '--stdin', '--read-only'], 0, raw).value
  assert.deepEqual(items.map((x: { label: string }) => x.label).sort(), [
    'heat',
    'insulation',
    'pace',
    'shelterSeconds',
  ])
  assert.equal(items.find((item: { label: string }) => item.label === 'heat').required, true)
  const cut = '{"version":1,"compose":[{"use":"trav'
  assert.equal(call(['complete', 'source', '--stdin'], 0, cut).value[0].label, 'traveller')
  assert.equal(
    call(['complete', 'source', '--stdin', '--offset', '999'], 1, cut).error.code,
    'language.offset',
  )
  assert.equal(
    call(['complete', 'source', '--stdin', '--session', 'summit'], 1, cut).error.code,
    'context.session',
  )
  const bad = call(['diagnose', 'source', '--stdin'], 0, cut)
  assert.equal(bad.value.valid, false)
  assert.equal(bad.value.diagnostics[0].match, 'syntax')
  assert.equal(call(['validate', 'source', '--stdin'], 1, cut).error.code, 'declaration.invalid')
  assert.equal(
    call(['apply', 'changes', '--session', 'summit', '--stdin', '--dry-run'], 1, cut).error.code,
    'input.syntax',
  )
  assert.equal(await content(), original)
  const shell = processRun(['complete', '--', 'complete', 's'])
  assert.equal(shell.status, 0)
  assert.deepEqual(shell.stdout.trim().split('\n'), ['shell', 'source'])
})

test('editor-only diagnostics cover additional schemas with no rules executed and clear on corrected input', () => {
  for (const [format, text] of [
    ['yaml', 'version: 1\ncompose:\n  - use: traveller\n    options: {id: Camp, heat: 102, pace: 3}'],
    ['json', '{"kind":"persistence","id":"north","version":1,"gameVersion":0,"policies":[]}'],
    ['yaml', '- kind: spawn\n  entity: {id: 4}'],
    [
      'json',
      '{"version":1,"entities":[{"kind":"entity","id":"Tower","rules":[{"kind":"when","trigger":{"kind":"at","time":0},"effects":[{"kind":"fail","code":"tower.closed"}]}],"components":[]}],"systems":[]}',
    ],
    ['yaml', 'version: 1\ncompose:\n  - use: traveller\n    options: {id: Camp, heat: 80, pace: 3}'],
  ] as const) {
    const expected = tools.diagnostics({ name: '-', format, text })
    const result = cli(['diagnose', 'source', '--stdin', '--input-format', format], 0, text).value
    assert.deepEqual(result, { valid: expected.length === 0, diagnostics: expected })
    assert.ok(!result.diagnostics.some((item: { code: string }) => item.code === 'tower.closed'))
    if (text.includes('102')) assert.ok(!result.valid)
    if (text.includes('80') || text.includes('tower.closed')) assert.ok(result.valid)
  }
})
