import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { type Diagnostic } from '../packages/engine/src/authoring'
import {
  game,
  entity,
  component,
  rule,
  when,
  event,
  fail,
  onError,
  recover,
  reject,
  compileGame,
} from '../packages/engine/src/composition'

function inspect(files: Record<string, string>, ...args: string[]) {
  const root = mkdtempSync(join(tmpdir(), 'everlight-source-'))
  try {
    for (const [name, text] of Object.entries(files)) writeFileSync(join(root, name), text)
    const file = join(root, Object.keys(files)[0])
    const result = spawnSync(
      process.execPath,
      [
        '--import',
        'tsx',
        'scripts/inspect-game.ts',
        file,
        ...args.map((arg) => arg.replace('@', root + '/')),
      ],
      { encoding: 'utf8' },
    )
    assert.equal(result.status, 1, result.stderr)
    assert.equal(result.stderr, '')
    const report = JSON.parse(result.stdout)
    const locations = report.locations as Diagnostic[]
    assert.ok(Array.isArray(locations), result.stdout.slice(0, 300))
    return {
      file,
      report,
      locations,
      selected: locations.map((x) =>
        files[x.file!.slice(root.length + 1)].slice(x.start.offset, x.end.offset),
      ),
    }
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}
test('CLI maps nested causes into the main game even when the replay was read last', () => {
  const declaration = game(
    entity(
      'Cabin',
      component('logs', 1),
      rule(
        'light',
        when(
          event('light'),
          recover(reject('logs.wet'), onError('logs.wet', fail('briquette.missing'))),
        ),
      ),
    ),
  )
  const data = JSON.stringify(declaration, null, 2)
  const { file, locations, selected, report } = inspect(
    { 'cabin.json': data, 'night.json': '[{"at":1,"event":"light"}]' },
    '--replay=@night.json',
    '--trace',
  )
  const run = compileGame(declaration).create()
  run.advanceTo(1)
  const expected = run.trySend('light')
  if (expected.ok) assert.fail()
  assert.deepEqual(report.error, expected.error)
  assert.deepEqual(
    locations.map((x) => x.file),
    [file, file],
  )
  assert.deepEqual(
    selected.map((s) => JSON.parse(s).code),
    ['briquette.missing', 'logs.wet'],
  )
  assert.equal(locations[1].parent, 0)
})
test('CLI selects the conflicting feature call in a generated game and validation paths in YAML', () => {
  const text =
    'version: 1\ncompose:\n  - use: traveller\n    options: {id: Ada, heat: 50, pace: 2}\n  - use: traveller\n    options: {id: Ada, heat: 60, pace: 4}\n'
  const result = inspect({ 'hike.yaml': text })
  assert.equal(result.locations[0].match, 'generated')
  assert.equal(result.locations[0].start.line, 6)
  assert.deepEqual(result.selected, ['{id: Ada, heat: 60, pace: 4}'])
  const validation = inspect({ 'hike.yaml': text.replace('heat: 60, pace: 4', 'heat: 130, pace: -4') })
  assert.deepEqual(validation.selected, ['130', '-4'])
})
test('A malformed or unbound replay has its own file and selection, never a span in the game', () => {
  const gameText = JSON.stringify(game(entity('Cabin', component('logs', 1))))
  for (const [file, expected] of [
    ['[{"at": 0, "event": }]', '}'],
    ['[{"at": -7, "event": "light"}]', '-7'],
    ['[{"at": 0, "event": "light"}]', '{"at": 0, "event": "light"}'],
  ]) {
    const { locations, selected } = inspect(
      { 'game.json': gameText, 'events.json': file },
      '--replay=@events.json',
    )
    assert.ok(locations[0].file!.endsWith('/events.json'))
    assert.deepEqual(selected, [expected])
  }
})

test('A missing plug-in is diagnosed in the selection before reading the game', () => {
  const files = {
    'unread.json': '{',
    'modules.yaml':
      'kind: plugins\nversion: 1\nrequires:\n  - {id: genre.orchard, version: 1}\n  - {id: simulation.drought, version: 4}\n',
  }
  const { locations, selected, report } = inspect(files, '--plugins=@modules.yaml')
  assert.equal(report.error.code, 'plugin.missing')
  assert.deepEqual(report.error.path, ['requires', 1])
  assert.match(locations[0].file!, /modules\.yaml$/)
  assert.deepEqual(selected, ['{id: simulation.drought, version: 4}'])
})
test('The selected library rejects calls outside the chosen packages at the original use', () => {
  const { locations, report, selected } = inspect(
    {
      'grove.yaml': 'version: 1\ncompose:\n  - use: harvest\n    options: {}\n',
      'modules.yaml': 'kind: plugins\nversion: 1\nrequires: [{id: simulation.forest, version: 1}]\n',
    },
    '--plugins=@modules.yaml',
  )
  assert.equal(report.error.code, 'schema.invalid')
  assert.match(locations[0].file!, /grove\.yaml$/)
  assert.deepEqual(selected, ['harvest'])
})

test('CLI reports truncated detail counts once and keeps the last displayed source range', () => {
  const doc = JSON.stringify({
    version: 1,
    systems: [],
    entities: Array.from({ length: 3 }, (_, i) => ({
      kind: 'entity',
      id: 'Group' + i,
      components: Array.from({ length: 81 }, (_, j) => i * 81 + j),
      rules: [],
    })),
  })
  const { report, locations, selected } = inspect({ 'crowded.json': doc })
  assert.equal(report.error.context.totalIssues, 243)
  assert.equal(report.error.context.omittedIssues, 43)
  assert.equal(report.issues.length, 200)
  assert.equal(locations.length, 200)
  assert.equal(locations[0].omitted, 43)
  assert.equal(locations[1].omitted, undefined)
  assert.equal(selected[199], '199')
})

test('A batch of replays reports the exact command in the original trial, including a second run with the same event', () => {
  const doc = JSON.stringify({
    version: 1,
    kind: 'trials',
    game: game(
      entity('Ship', component('cargo', 0), rule('move', when(event('dock'), reject('at.capacity')))),
    ),
    signals: [{ kind: 'ref', entity: 'Ship', component: 'cargo' }],
    runs: ['Ship', 'Unknown'].map((entity, i) => ({
      kind: 'trial',
      id: 'dock' + i,
      recording: { through: 2, inputs: [{ at: 1, event: 'dock', entity }] },
    })),
  })
  const { report, locations, selected } = inspect({ 'docks.json': doc })
  assert.equal(report.error.code, 'input.event')
  assert.deepEqual(locations[0].source, ['runs', 1, 'recording', 'inputs', 0])
  assert.deepEqual(JSON.parse(selected[0]), { at: 1, event: 'dock', entity: 'Unknown' })
})

test('CLI starts Node workers, preserves original row numbers, and rejects invalid worker options', () => {
  const doc = JSON.stringify({
    version: 1,
    kind: 'trials',
    game: game(entity('Ship', component('cargo', 1))),
    signals: [{ kind: 'ref', entity: 'Ship', component: 'cargo' }],
    runs: ['first', 'second', 'dense', 'fourth'].map((id) => ({
      kind: 'trial',
      id,
      recording: { through: 1, ...(id === 'dense' && { step: 0.000001 }) },
    })),
  })
  const files = { 'boats.json': doc }
  const parallel = inspect(files, '--workers=2')
  assert.equal(parallel.report.error.code, 'trial.captureLimit')
  assert.deepEqual(parallel.report.runs, inspect(files).report.runs)
  assert.equal(JSON.parse(parallel.selected[0]).id, 'dense')
  function invalid(...options: string[]) {
    const result = spawnSync(
      process.execPath,
      ['--import', 'tsx', 'scripts/inspect-game.ts', 'missing.json', ...options],
      { encoding: 'utf8' },
    )
    assert.equal(result.status, 1)
    assert.equal(result.stderr, '')
    const report = JSON.parse(result.stdout)
    assert.equal(report.locations, undefined)
    return report.error.code
  }
  for (const size of ['0', '0x1', '1.5', '17', '1e0'])
    assert.equal(invalid('--workers=' + size), 'trial.size')
  assert.equal(invalid('--workers=2', '--ir'), 'trial.option')
  assert.equal(
    inspect({ 'ship.json': JSON.stringify(game(entity('Ship', component('cargo', 1)))) }, '--workers=2')
      .report.error.code,
    'trial.option',
  )
})
