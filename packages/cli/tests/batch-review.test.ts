import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { parse, stringify } from 'yaml'
import {
  at,
  compileGame,
  entity,
  fail,
  game,
  ref,
  seconds,
  when,
} from '../../../src/engine/composition/index.js'
import { reviewer } from '../../../src/engine/review.js'
import { trials, trial, until, compileTrials } from '../../../src/engine/trials/index.js'
import { languageTools } from '../../../src/engine/language/index.js'
import { reviewSource } from '../../../src/studio/source-review.js'
import { createRegistry, execute, unwrap } from '../src/index.js'
import { parseArgv } from '../src/argv.js'
import { cli, processRun, root } from './process.js'

const example = (name: string) => readFileSync(root + 'packages/cli/examples/' + name, 'utf8')
const ferry = compileGame(parse(example('ferry.game.yaml'))).ir
const inputs = JSON.parse(example('ferry.replay.json'))
const survey = trials(
  ferry,
  ref('Counter', 'stock'),
  trial('closed', { through: 0.25, inputs }),
  trial('crossing', { through: 1, inputs }),
)
const json = JSON.stringify(survey)
const check = reviewer()
const registry = createRegistry()
const grid = parse(example('coast.streaming.yaml'))

test('trial review links all recordings without playing them, then points to the interrupted input and its two rules', () => {
  for (const format of ['json', 'yaml'] as const) {
    const text = format === 'json' ? json : stringify(survey)
    const input = { name: '-', text, format }
    const checked = check.validate(input)
    assert.ok(checked.ok)
    const { ok: _, ...linked } = checked
    const validated = cli(['validate', 'source', '--stdin'], 0, text).value
    assert.deepEqual(validated, { ...linked, valid: true })
    assert.deepEqual(validated.trials, { runs: 2, signals: 1 })
    const short = check.preview({ ...input, through: 0.75 })
    assert.ok(short.ok)
    const preview = cli(['preview', 'source', '--stdin', '--at', '750ms'], 0, text).value
    assert.deepEqual({ ok: true, ...preview }, short)
    const failed = cli(['preview', 'source', '--stdin'], 1, text)
    const full = reviewSource(input)
    assert.ok(!full.ok)
    assert.deepEqual(full, check.preview(input))
    assert.deepEqual(failed.error, full.error)
    assert.deepEqual(failed.locations, full.locations)
    assert.deepEqual(full.locations[0].source, ['runs', 1, 'recording', 'inputs', 2])
    assert.deepEqual(
      full.locations.map((d) => d.code),
      ['trial.unhandled', 'route.none', 'dock.closed'],
    )
    assert.equal(full.locations[1].source[0], 'game')
    assert.deepEqual(cli(['diagnose', 'source', '--stdin'], 0, text).value, {
      valid: true,
      diagnostics: [],
    })
  }
})

test('a limited observation composes without mutating shorter runs or dropping future inputs and workers agree', () => {
  const clipped = until(seconds(0.5))(survey)
  const command = ['compile', 'trials', '--stdin', '--at', '500ms', '--pass-through']
  const result = processRun(command, json)
  assert.equal(result.status, 0, result.stderr)
  assert.deepEqual(JSON.parse(result.stdout), clipped)
  assert.deepEqual(
    clipped.runs.map((x) => x.recording.through),
    [0.25, 0.5],
  )
  assert.deepEqual(clipped.runs[1].recording.inputs, inputs)
  assert.deepEqual(cli(['compile', 'trials', '--stdin', '--at', '10s'], 0, result.stdout).value, clipped)
  const expected = unwrap(compileTrials(clipped).run())
  for (const workers of [[], ['--workers', '2']]) {
    assert.deepEqual(
      cli(['run', 'trials', '--stdin', '--at', '500ms', ...workers], 0, json).value,
      expected,
    )
  }
  assert.equal(cli(['run', 'trials', '--stdin', '--at', '1earth'], 1, json).error.code, 'time.invalid')
})

test('streaming validation leaves deferred assets unopened and points only into the failing inline cell', async () => {
  const name = 'coast.yaml'
  const text = example('coast.streaming.yaml')
  const source = { name, text, format: 'yaml' as const }
  const expected = check.preview({ ...source, through: 1 })
  assert.ok(expected.ok)
  let reads = 0
  const args = ['preview', 'source', '-f', name, '--at', '1s']
  const result = await execute(
    parseArgv(args, registry, 'cells').command,
    {
      project: '.',
      permissions: ['read', 'execute', 'preview', 'filesystem'],
      async read(file) {
        assert.equal(file, name)
        reads++
        return text
      },
    },
    registry,
  )
  assert.equal(reads, 1)
  assert.ok(result.ok)
  assert.deepEqual({ ok: true, ...(result.value as object) }, expected)
  assert.deepEqual(expected.streaming, {
    chunks: 2,
    inline: 1,
    bodies: 0,
    deferred: [{ chunk: 'west', asset: 'harbor' }],
  })
  assert.deepEqual(cli(['validate', 'source', '--stdin'], 0, text).value.streaming, expected.streaming)
  const doc = structuredClone(grid)
  doc.chunks[1].source = game(entity('Station', when(at(seconds(1)), fail('station.closed'))))
  const broken = JSON.stringify(doc, null, 2)
  assert.ok(cli(['validate', 'source', '--stdin'], 0, broken).value.valid)
  const failed = cli(['preview', 'source', '--stdin', '--at', '1s'], 1, broken)
  const reference = reviewSource({ text: broken, name: '-', format: 'json', through: 1 })
  assert.ok(!reference.ok)
  assert.equal(reference.error.code, 'stream.unhandled')
  assert.deepEqual(failed.error, reference.error)
  assert.deepEqual(failed.locations, reference.locations)
  assert.equal(failed.locations[0].source[1], 1)
  assert.equal(failed.locations[1].source[1], 1)
  assert.equal(failed.locations[1].code, 'station.closed')
})

test('language completions and diagnostics for partial grids and recordings match the public language service', () => {
  for (const [format, draft, want] of [
    ['yaml', 'kind: streaming\ngrid:\n  rad|', 'radius'],
    ['yaml', 'kind: trials\nruns:\n  - recording:\n      sam|', 'samples'],
    ['json', '{"kind":"trials","runs":[{"recording":{"th|":3}}]}', 'through'],
  ] as const) {
    const text = draft.replace('|', ''),
      offset = draft.indexOf('|')
    const edited = cli(
      ['complete', 'source', '--stdin', '--input-format', format, '--offset', String(offset)],
      0,
      text,
    ).value
    const direct = unwrap(languageTools().complete({ name: '-', text, format }, offset))
    assert.deepEqual(edited, direct)
    assert.ok(direct.some((s) => s.label === want))
  }
  const invalid = structuredClone(survey)
  invalid.runs[1].recording.inputs[2].event = 'unknown'
  const source = JSON.stringify(invalid)
  const result = cli(['diagnose', 'source', '--stdin'], 0, source)
  assert.equal(result.value.valid, false)
  assert.deepEqual(result.value.diagnostics[0].source, ['runs', 1, 'recording', 'inputs', 2])
})
