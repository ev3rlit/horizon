import assert from 'node:assert/strict'
import test from 'node:test'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { parse, stringify } from 'yaml'
import { evaluateIntent, solveIntent } from '../../../src/engine/intent/index.js'
import type { Diagnostic } from '../../../src/engine/authoring.js'
import { gameFeatures } from '../../../works/library.js'
import { cli, root } from './process.js'
import { project, pin } from './sessions.js'
import { createRegistry, execute, unwrap } from '../src/index.js'
import { localEnvironment } from '../src/node.js'
import { parseArgv } from '../src/argv.js'

const file = 'works/scout.intent.yaml'
const raw = await readFile(root + file, 'utf8')
const spec = parse(raw)
const env = { features: gameFeatures }
const segment = (src: string, d: Diagnostic) => src.slice(d.start.offset, d.end.offset)

test('failed intent goals retain observations and point to the exact authoring range in a process, SDK and explanation', async () => {
  const args = ['test', 'intent', '-f', file, '--request-id', 'verify-goal']
  const response = cli(args, 1)
  assert.deepEqual(response.observed, unwrap(evaluateIntent(spec, env)))
  assert.equal(response.locations[0].file, file)
  assert.deepEqual(response.locations[0].source, ['goals', 0])
  assert.match(segment(raw, response.locations[0]), /expected: 65/)
  const registry = createRegistry()
  assert.deepEqual(
    await execute(
      parseArgv(args, registry, 'goal').command,
      { ...localEnvironment(root), project: '.' },
      registry,
    ),
    response,
  )
  const explained = cli(['explain', 'error', '--stdin'], 0, JSON.stringify(response))
  assert.deepEqual(explained.value.locations, response.locations)
  const limit = cli(['solve', 'intent', '-f', file, '--frames', '1'], 1)
  assert.equal(limit.error.code, 'intent.budget')
  assert.deepEqual(limit.locations[0].source, ['goals'])
  const invalid = cli(['validate', 'intent', '--stdin'], 1, raw.replace('expected: 65', 'expected: hot'))
  assert.deepEqual(invalid.locations[0].source, ['goals', 0, 'expected'])
})

test('nested feature validation and generated entities keep core paths while selecting the enclosing intent source', () => {
  const bad =
    '# 🎫\r\n' +
    raw.replace('interval: 1, cooling: 3', 'interval: 0, cooling: -53').replaceAll('\n', '\r\n')
  const result = cli(['test', 'intent', '--stdin'], 1, bad)
  const direct = evaluateIntent(parse(bad), env)
  assert.ok(!direct.ok)
  assert.deepEqual(result.error, direct.error)
  assert.deepEqual(
    result.locations.map((d: Diagnostic) => [d.source, segment(bad, d)]),
    [
      [['source', 'compose', 1, 'options', 'interval'], '0'],
      [['source', 'compose', 1, 'options', 'cooling'], '-53'],
    ],
  )
  const twins = structuredClone(spec)
  twins.source.compose.push(twins.source.compose[0])
  const text = JSON.stringify(twins)
  for (const verb of ['test', 'solve']) {
    const failed = cli([verb, 'intent', '--stdin'], 1, text)
    assert.deepEqual(failed.error.path, ['source', 'entities', 1, 'id'])
    const origin = failed.locations[0]
    assert.equal(origin.match, 'generated')
    assert.deepEqual(origin.source, ['source', 'compose', 2, 'options'])
    assert.deepEqual(origin.origin, origin.source)
    assert.deepEqual(JSON.parse(segment(text, origin)), spec.source.compose[0].options)
  }
})

test('scenario candidate errors select the edited value or original option and preserve both files', async (t) => {
  const { dir, call } = await project(t)
  const { change } = unwrap(solveIntent(spec, env))
  const story = stringify(spec.source).replace('interval: 1', 'interval: 0')
  const target = join(dir, 'story.yaml')
  const path = join(dir, 'update.json')
  const edit = structuredClone(change)
  edit.edits[0].to = { exists: true, value: -53 }
  const candidate = JSON.stringify(edit)
  await writeFile(target, story)
  await writeFile(path, candidate)
  const args = ['scenario', '-f', 'story.yaml', '--change', 'update.json']
  const revision = localEnvironment(dir).documents!.revision(story)
  for (const command of [
    ['plan', ...args],
    ['apply', ...args, ...pin(revision)],
  ]) {
    const result = call(command, 1)
    assert.equal(result.error.code, 'schema.invalid')
    assert.deepEqual(
      result.locations.map((d: Diagnostic) => [
        d.file,
        d.source,
        segment(d.file === 'story.yaml' ? story : candidate, d),
      ]),
      [
        ['story.yaml', ['compose', 1, 'options', 'interval'], '0'],
        ['update.json', ['edits', 0, 'to', 'value'], '-53'],
      ],
    )
    assert.deepEqual(result.locations[1].path, ['compose', 1, 'options', 'cooling'])
    assert.equal(await readFile(target, 'utf8'), story)
    assert.equal(await readFile(path, 'utf8'), candidate)
  }
  const stale = structuredClone(change)
  stale.edits[0].from = { exists: true, value: 999 }
  const conflict = call(
    ['plan', 'scenario', '-f', 'story.yaml', '--change', '-'],
    1,
    JSON.stringify(stale),
  )
  assert.equal(conflict.error.code, 'intent.conflict')
  assert.deepEqual(conflict.locations[0].source, ['edits', 0])
  assert.equal(conflict.locations[0].file, '-')
  const malformed = call(['plan', 'scenario', '-f', 'story.yaml', '--change', '-'], 1, '{"edits":')
  assert.deepEqual(malformed.error.path, ['arguments', 'change'])
  assert.equal(await readFile(target, 'utf8'), story)
})
