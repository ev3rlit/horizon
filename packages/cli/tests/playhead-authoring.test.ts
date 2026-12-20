import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { parse, stringify } from 'yaml'
import {
  compilePlayhead,
  compilePlayheadResult,
  playhead,
  playWhen,
  pauseWhen,
  resumeWhen,
  seekWhen,
  stopWhen,
} from '../../../src/engine/animation/index.js'
import { at, event, seconds, payload, frequency, every } from '../../../src/engine/composition/index.js'
import { createRegistry, execute } from '../src/index.js'
import { parseArgv } from '../src/argv.js'
import { project } from './sessions.js'
import { cli, processRun, root } from './process.js'

const file = 'packages/cli/examples/lift.playhead.yaml'
const head = compilePlayhead(parse(readFileSync(root + file, 'utf8')))
const json = (value: unknown) => JSON.stringify(value)
const origin = playWhen(at(seconds(0)))
const pause = pauseWhen(at(seconds(0.25)))
const resume = resumeWhen(at(seconds(0.75)))
const seek = seekWhen(event('scrub'), payload())
const stop = stopWhen(event('reset'))
const controls = [origin, pause, resume, seek, stop]
const create = ['create', 'playhead', 'Lift', '--stdin']
test('extract triggers and seek expressions and reassemble a playhead in the authored order', async (t) => {
  const { call, dir } = await project(t)
  assert.deepEqual(cli(['get', 'controls', '-f', file]).value, controls)
  const parts = []
  for (const [i, control] of controls.entries()) {
    const read = ['export', 'control', String(i), '-f', file]
    const trigger = cli([...read, '--emit', 'trigger']).value
    assert.deepEqual(trigger, control.trigger)
    const options = ['create', 'control', control.kind, '--stdin']
    if (control.kind === 'seek') {
      const expression = cli([...read, '--emit', 'seconds']).value
      assert.deepEqual(expression, control.seconds)
      await writeFile(join(dir, 'destination.json'), json(expression))
      options.push('--expression', 'destination.json')
    }
    const result = call(options, 0, json(trigger)).value
    assert.deepEqual(result, control)
    parts.push(result)
  }
  await writeFile(join(dir, 'pause.yaml'), stringify(parts[1]))
  const start = call([...create, '--with', 'pause.yaml'], 0, json(parts[0])).value
  assert.deepEqual(start, playhead('Lift', origin, pause))
  await writeFile(join(dir, 'start.json'), json(start))
  const appended = call(
    ['compose', 'playhead', '-f', 'start.json', '--with', '-'],
    0,
    json(parts.slice(2)),
  ).value
  assert.deepEqual(appended, head.ir)
  assert.deepEqual(cli(create, 0, json(parts)).value, appended)
  assert.deepEqual(cli(['export', 'control', '3', '-f', file]).value, seek)
  const completion = processRun(['complete', '--', 'export', 'control', '-f', file, ''])
  assert.equal(completion.stdout, '0\n1\n2\n3\n4\n')
})

test('merged conflicts name the actual second document, preserving the engine issue and the original item offset', async (t) => {
  const { call, dir } = await project(t)
  const cadence = playWhen(frequency(2))
  const conflict = stopWhen(every(seconds(0.5)))
  const base = playhead('Signal', cadence)
  await writeFile(join(dir, 'head.json'), json(base))
  const command = ['compose', 'playhead', '-f', 'head.json', '--with', '-']
  const data = [origin, conflict]
  const issue = call(command, 1, stringify(data))
  const expected = compilePlayheadResult(playhead(base, data))
  assert.ok(!expected.ok)
  assert.deepEqual(issue.error, expected.error)
  assert.equal(issue.error.code, 'animation.controlConflict')
  assert.equal(issue.locations[0].file, '-')
  assert.deepEqual(issue.locations[0].source, [1, 'trigger', 'period'])
  const invalid = call(command, 1, json(seekWhen(event('back'), -1)))
  assert.equal(invalid.error.code, 'time.duration')
  assert.deepEqual(invalid.locations[0].source, ['seconds'])
  const bad = cli(create, 1, json([origin, origin]))
  assert.deepEqual(bad.locations[0].source, [1, 'trigger', 'time'])
  const malformed = cli(create, 1, json([{ ...seek, seconds: { kind: 'unsafe' } }]))
  assert.deepEqual(malformed.locations[0].source.slice(0, 2), [0, 'seconds'])
})
test('a control index, seek arguments, source limits and one stdin are checked before linking', async () => {
  const exportOne = ['export', 'control']
  assert.equal(
    cli([...exportOne, '0', '-f', file, '--emit', 'seconds'], 1).error.code,
    'control.seconds',
  )
  assert.equal(cli([...exportOne, '5', '-f', file], 1).error.code, 'control.missing')
  assert.equal(cli([...exportOne, '01', '-f', file], 1).error.code, 'schema.invalid')
  assert.equal(cli(['create', 'control', 'seek', '--stdin'], 1).error.code, 'input.required')
  assert.equal(
    cli(['create', 'control', 'play', '--stdin', '--expression', 'x.json'], 1).error.code,
    'input.conflict',
  )
  assert.equal(
    cli(['create', 'control', 'seek', '--stdin', '--expression', '-'], 1).error.code,
    'input.conflict',
  )
  const registry = createRegistry()
  const plan = (argv: string[]) => parseArgv(argv, registry, 'lift').command
  const many = Array.from({ length: 128 }, (_, i) => pauseWhen(event('hold' + i)))
  let reads = 0
  const host = {
    project: '.',
    permissions: ['read', 'filesystem'] as const,
    stdin: async () => json(many),
    read: async () => {
      reads++
      return json(stop)
    },
  }
  const result = await execute(plan(create), host, registry)
  assert.ok(result.ok, JSON.stringify(result))
  assert.deepEqual(result.value, playhead('Lift', many))
  const excess = await execute(plan([...create, '--with', 'more.json']), host, registry)
  assert.ok(!excess.ok)
  assert.equal(excess.locations?.[0].file, 'more.json')
  assert.equal(reads, 1)
})
