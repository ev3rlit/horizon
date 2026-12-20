import assert from 'node:assert/strict'
import test from 'node:test'
import { join } from 'node:path'
import { readFileSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { parse, stringify } from 'yaml'
import {
  compileMusic,
  compileMusicResult,
  inspectMusic,
  maxStems,
  music,
  stem,
  crossfade,
  onOutput,
  replaceRoute,
  removeStem,
  removeRoute,
} from '../../../src/engine/audio/index.js'
import { seconds } from '../../../src/engine/composition/index.js'
import { inspector, readout, valueAt } from '../../../src/engine/inspection/index.js'
import { createRegistry, execute } from '../src/index.js'
import { parseArgv } from '../src/argv.js'
import { cli, processRun, root } from './process.js'
import { project } from './sessions.js'

const combat = music(
  'Combat',
  stem('ambient'),
  stem('battle'),
  onOutput('engage', crossfade('battle', seconds(2)), 'Watch'),
  onOutput('clear', crossfade('ambient', seconds(5))),
)
const port = music(
  'Port',
  combat,
  stem('siren'),
  onOutput('alarm', crossfade('siren', seconds(1))),
  replaceRoute(onOutput('clear', crossfade('ambient', seconds(3)))),
)
const plan = compileMusic(port)
const file = 'packages/cli/examples/port.music.yaml'
const args = ['music', '-f', file]
function reference(...argv: string[]) {
  const res = processRun(argv, '', ['--import', 'tsx', 'scripts/inspect-game.ts'])
  assert.equal(res.status, 0, res.stderr + res.stdout)
  return JSON.parse(res.stdout)
}
test('compile a nested score with a replacement, preserving its output filter, stem indices and inspector rows', async (t) => {
  const { dir } = await project(t)
  assert.deepEqual(parse(readFileSync(root + file, 'utf8')), port)
  assert.deepEqual(cli(['get', 'schema', 'music']).value, reference('--schema=music'))
  const expected = inspectMusic(plan)
  assert.deepEqual(cli(['validate', ...args]).value, { valid: true, id: 'Port', stems: 3, routes: 3 })
  const raw = processRun(['validate', ...args, '--pass-through'])
  assert.equal(raw.status, 0, raw.stderr)
  assert.deepEqual(JSON.parse(raw.stdout), port)
  assert.deepEqual(cli(['compile', 'music', '--stdin'], 0, raw.stdout).value, reference(file, '--ir'))
  const info = cli(['inspect', ...args, '--read-only']).value
  assert.deepEqual(info.music, expected)
  assert.deepEqual({ ok: true, ...info }, reference(file))
  for (const key of ['routes', 'stems', 'steps'] as const)
    assert.deepEqual(cli(['compile', ...args, '--emit', key]).value, plan[key])
  const screen = inspector(
    'Signal',
    readout('source', '발신자', valueAt('routes', 0, 'entity'), ' → ', valueAt('stems', 1, 'id')),
  )
  const view = join(dir, 'route.inspector.yaml')
  await writeFile(view, stringify(screen))
  const actual = cli(['inspect', ...args, '--inspector', '-'], 0, stringify(screen)).value
  assert.deepEqual({ ok: true, ...actual }, reference(file, '--inspector=' + view))
  assert.equal(actual.inspection.values[0].value, 'Watch → battle')
})
test('locate every stem and route including the previous route, even when their names coincide', async () => {
  const registry = createRegistry()
  const score = music(
    'Deck',
    port,
    stem('alarm'),
    removeRoute('alarm'),
    removeStem('ambient'),
    stem('ambient'),
  )
  const expected = inspectMusic(compileMusic(score))
  const where = ['explain', 'music', '--stdin', '--request-id', 'where']
  const command = parseArgv(where, registry, 'where').command
  for (const text of [
    '\ufeff# 🏝️ 아침\r\n' + stringify(score).replaceAll('\n', '\r\n'),
    JSON.stringify(score),
  ]) {
    const host = {
      project: '.',
      permissions: ['read', 'filesystem'] as const,
      async read() {
        throw Error('unexpected file read')
      },
      stdin: async () => text,
    }
    const result = await execute(command, host, registry)
    if (!result.ok) assert.fail(result.error.code)
    const response = cli(where, 0, text)
    assert.deepEqual(result, response)
    const located = response.value
    const recover = (row: { source: { source: unknown }; previous?: { source: unknown } }) => ({
      ...row,
      source: row.source.source,
      ...(row.previous && { previous: row.previous.source }),
    })
    for (const key of ['routes', 'stems', 'steps'] as const)
      assert.deepEqual(located[key].map(recover), expected[key])
    assert.equal(located.stems[0].id, 'battle')
    const replaced = located.steps.find((s: { kind: string }) => s.kind === 'replace')
    assert.match(text.slice(replaced.previous.start.offset, replaced.previous.end.offset), /clear/)
    assert.match(text.slice(replaced.source.start.offset, replaced.source.end.offset), /replaceRoute/)
    assert.equal(located.steps.filter((s: { id: string }) => s.id === 'alarm').length, 3)
  }
})
test('an empty score, duplicate or missing route, absent target, inexact duration and excess stems retain engine diagnostics', () => {
  const invalid = [
    music('Empty'),
    music('Twice', combat, stem('battle')),
    music('Missing', combat, removeRoute('lost')),
    music('Gone', combat, removeStem('ambient')),
    music('TooEarly', combat, onOutput('tiny', crossfade('ambient', seconds(0.0000001)))),
    music(
      'Full',
      Array.from({ length: maxStems + 1 }, (_, i) => stem('voice' + i)),
    ),
  ]
  for (const score of invalid) {
    const ref = compileMusicResult(score)
    assert.ok(!ref.ok)
    const fail = cli(['validate', 'music', '--stdin'], 1, stringify(score))
    assert.deepEqual(fail.error, ref.error)
    assert.deepEqual(fail.locations[0].source, ref.error.path)
  }
})
