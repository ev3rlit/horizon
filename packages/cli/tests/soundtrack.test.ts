import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { stringify } from 'yaml'
import { seconds } from '../../../src/engine/composition/index.js'
import { inspector, readout, valueAt } from '../../../src/engine/inspection/index.js'
import {
  music,
  stem,
  onOutput,
  crossfade,
  soundtrack,
  compileSoundtrack,
  compileSoundtrackResult,
  inspectSoundtrack,
} from '../../../src/engine/audio/index.js'
import { createRegistry, execute, unwrap } from '../src/index.js'
import { parseArgv } from '../src/argv.js'
import { cli, processRun, root } from './process.js'
import { project } from './sessions.js'

const file = 'packages/cli/examples/watch.soundtrack.json'
const args = ['soundtrack', '-f', file]
function reference(...argv: string[]) {
  const result = processRun(argv, '', ['--import', 'tsx', 'scripts/inspect-game.ts'])
  assert.equal(result.status, 0, result.stderr + result.stdout)
  return JSON.parse(result.stdout)
}
const theme = music(
  'Watch',
  stem('ambient'),
  stem('battle'),
  stem('siren'),
  onOutput('engage', crossfade('battle', seconds(2))),
  onOutput('alarm', crossfade('siren', seconds(1))),
  onOutput('clear', crossfade('ambient', seconds(5))),
)
function signal(name: string, time: number, rule: number, entity = 'Watch') {
  return { name, time, rule: 'Watch#' + rule, entity, value: 1 }
}
const take = soundtrack(theme, signal('engage', 0, 1), signal('alarm', 1, 2), signal('clear', 1.5, 3))
const plan = compileSoundtrack(take)

test('inspect one interrupted fade against the engine file inspector and source reviewer with and without a time', async (t) => {
  const { dir } = await project(t)
  assert.deepEqual(JSON.parse(readFileSync(root + file, 'utf8')), take)
  assert.deepEqual(cli(['get', 'schema', 'soundtrack']).value, reference('--schema=soundtrack'))
  assert.deepEqual(cli(['validate', ...args]).value, {
    valid: true,
    kind: 'soundtrack',
    music: 'Watch',
    outputs: 3,
    duration: 6.5,
    transitions: 3,
  })
  const raw = processRun(['validate', ...args, '--pass-through'])
  assert.equal(raw.status, 0, raw.stderr)
  assert.deepEqual(JSON.parse(raw.stdout), take)
  assert.deepEqual(
    cli(['compile', 'soundtrack', '--stdin'], 0, stringify(take)).value,
    reference(file, '--ir'),
  )
  for (const key of ['music', 'outputs', 'transitions'] as const)
    assert.deepEqual(
      cli(['compile', ...args, '--emit', key]).value,
      key === 'transitions' ? plan.transitions : take[key],
    )
  const info = cli(['inspect', ...args]).value
  assert.deepEqual({ ok: true, ...info }, reference(file))
  assert.deepEqual(info.soundtrack, inspectSoundtrack(plan))
  const during = cli(['inspect', ...args, '--at', '1s500ms', '--read-only']).value
  assert.deepEqual({ ok: true, ...during }, reference(file, '--at=1s500ms'))
  assert.deepEqual(during.frame, cli(['preview', 'source', '-f', file, '--at', '1.5']).value.music.frame)
  assert.equal(during.frame.output, 2)
  for (const [i, expected] of [0.5, 0.5, Math.SQRT1_2].entries())
    assert.ok(Math.abs(during.frame.gains[i] - expected) < 1e-12)
  const panel = stringify(
    inspector(
      'Listening',
      readout('count', '출력 기록', valueAt('outputs'), '회'),
      readout('finish', '전환 종료', valueAt('duration'), '초'),
    ),
  )
  const name = join(dir, 'listen.inspector.yaml')
  await writeFile(name, panel)
  const shown = cli(['inspect', ...args, '--inspector', '-'], 0, panel).value
  assert.deepEqual({ ok: true, ...shown }, reference(file, '--inspector=' + name))
  assert.equal(shown.inspection.values[1].value, '6.5초')
  assert.equal(
    cli(['inspect', ...args, '--at', '1s', '--inspector', '-'], 1, panel).error.code,
    'input.conflict',
  )
})
test('seek the same mix in either direction using engine rounding, pre-roll and late transitions', async () => {
  const registry = createRegistry()
  const host = {
    project: '.',
    permissions: ['read', 'filesystem'] as const,
    async read() {
      return JSON.stringify(take)
    },
  }
  for (const [at, time] of [
    ['1s500ms', 1.5],
    ['6500ms', 6.5],
    ['0', 0],
    ['-1ms', -0.001],
    ['0.9999996', 0.9999996],
    ['1s', 1],
    ['250ms', 0.25],
    ['24h1s', 86401],
  ] as const) {
    const { command } = parseArgv(['query', ...args, '--at=' + at], registry, 'read')
    const out = await execute(command, host, registry)
    if (!out.ok) assert.fail(out.error.code)
    assert.deepEqual(out.value, unwrap(plan.read(time)))
  }
  assert.deepEqual(cli(['query', ...args]).value, unwrap(plan.read(0)))
  const late = soundtrack(theme, signal('engage', 86400, 1))
  const frame = cli(['query', 'soundtrack', '--stdin', '--at', '24h1s'], 0, stringify(late)).value
  assert.deepEqual(frame, unwrap(compileSoundtrack(late).read(86401)))
  assert.equal(frame.progress, 0.5)
  for (const at of ['-1s', '1e30', 'invalid']) {
    const bad = cli(['inspect', ...args, '--at=' + at], 1)
    assert.equal(bad.error.code, at === 'invalid' ? 'time.invalid' : 'music.time')
    assert.equal(bad.locations, undefined)
  }
})
test('filter senders, retain all outputs and keep repeated or simultaneous transitions in public route order', () => {
  const score = music(
    'Dock',
    stem('wind'),
    stem('water'),
    onOutput('dock', crossfade('water', seconds(2)), 'Skiff'),
    onOutput('cut', crossfade('water', seconds(0))),
  )
  const log = soundtrack(
    score,
    signal('dock', 0, 0),
    signal('dock', 1, 1, 'Skiff'),
    signal('dock', 1.25, 1, 'Skiff'),
    signal('cut', 1.25, 2),
    signal('other', 2, 3),
  )
  const expected = compileSoundtrack(log)
  const report = cli(['inspect', 'soundtrack', '--stdin', '--at', '1250ms'], 0, stringify(log)).value
  assert.deepEqual(report.soundtrack, inspectSoundtrack(expected))
  assert.equal(report.soundtrack.outputs, 5)
  assert.deepEqual(
    report.soundtrack.transitions.map((r: { output: number }) => r.output),
    [1, 3],
  )
  assert.deepEqual(report.frame.gains, [0, 1])
  assert.deepEqual(report.frame, unwrap(expected.read(1.25)))
})
test('timeline order, time precision and nested score failures keep the original file range', () => {
  for (const bad of [
    soundtrack(theme, signal('clear', 2, 1), signal('engage', 1, 2)),
    soundtrack(theme, signal('clear', 1.0000002, 1)),
    soundtrack(music('Empty')),
    soundtrack(music('Lost', theme, onOutput('lost', crossfade('missing', seconds(0))))),
  ]) {
    const expected = compileSoundtrackResult(bad)
    assert.ok(!expected.ok)
    const out = cli(['validate', 'soundtrack', '--stdin'], 1, stringify(bad))
    assert.deepEqual(out.error, expected.error)
    assert.deepEqual(out.locations[0].source, expected.error.path)
  }
})
