// Validate the command service's JSON output independently of Zod. The
// repository's Go checker looks up ../../docs relative to its working
// directory. Give it a disposable tree containing only CLI-owned exports.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import {
  audioGraph,
  bus,
  compileAudioGraph,
  control,
  gain,
  looping,
  mix,
  speaker,
} from '../../../src/engine/audio/index.ts'
import {
  compileGame,
  entity,
  event,
  game,
  signalKeySchema,
  referenceSiteSchema,
  rule as namedRule,
  targeted,
  when,
} from '../../../src/engine/composition/index.ts'
import { normalized } from '../../../src/engine/units/index.ts'
import { createRegistry, execute, operationSchema } from '../src/index.ts'
import { parseArgv } from '../src/argv.ts'
import { localEnvironment } from '../src/node.ts'
import { withCapture } from '../src/capture.ts'
import { offlineAudio } from '../src/audio.ts'
import { workspaceResources } from '../src/workspace.ts'
import { root, scout } from './process.ts'
import { parse as parseYaml } from 'yaml'
import { inventoryDocument } from '../../../examples/reactive-context/workbench.ts'
import { deckInputs } from './deck-inputs.mjs'
import { ridgeInputs } from './ridge-inputs.mjs'
import { assertEffect, sprayInputs, burstInputs, contactInputs } from './vfx-inputs.mjs'
import { gaitInputs } from './gait-inputs.mjs'

const registry = withCapture(
  createRegistry(
    ...workspaceResources,
    offlineAudio(() => assert.fail('device on schema read')),
  ),
  () => assert.fail('renderer on schema read'),
  () => assert.fail('encoder on schema read'),
)
const env = localEnvironment(root, { permissions: ['read', 'filesystem', 'execute'] })
const reports = join(root, 'artifacts/cli')
await mkdir(reports, { recursive: true })
const stage = await mkdtemp(join(reports, 'schemas-'))
const cwd = join(stage, 'tools/game-data')
const docs = join(stage, 'docs/schemas')
const file = join(stage, 'check-schemas')
const schemas = new Set()
const cases = []
async function saveSchema(id, doc) {
  assert.ok(!schemas.has(id), id)
  schemas.add(id)
  await writeFile(join(docs, id + '.schema.json'), JSON.stringify(doc))
}
const sample = (schema, label, input, valid) => {
  assert.ok(schemas.has(schema), schema)
  cases.push({ schema, label, input, valid })
}
const key = (verb, kind, side) => [verb, kind, side].join('_')
function request(argv) {
  return parseArgv(argv, registry, 'schema-check', root).command
}
async function success(argv, host = env) {
  const command = request(argv)
  const response = await execute(command, host, registry)
  assert.ok(response.ok, JSON.stringify(response))
  sample(key(command.verb, command.resource.kind, 'command'), 'valid request', command, true)
  sample(key(command.verb, command.resource.kind, 'response'), 'actual result', response, true)
  return response
}
try {
  await mkdir(cwd, { recursive: true })
  await mkdir(docs, { recursive: true })
  const probe = request(scout)
  const failure = await execute({}, env, registry)
  assert.equal(failure.ok, false)
  for (const { kind, operations } of registry.list()) {
    for (const { verb } of operations) {
      for (const side of ['command', 'response']) {
        const id = key(verb, kind, side)
        await saveSchema(id, operationSchema(registry, verb, kind, side))
        if (side === 'command')
          sample(
            id,
            'invalid protocol version',
            { ...probe, verb, resource: { kind }, protocolVersion: '0' },
            false,
          )
        else {
          sample(id, 'actual rejection', failure, true)
          sample(id, 'failure carrying a success value', { ...failure, value: {} }, false)
        }
      }
    }
  }
  const examples = 'packages/cli/examples/'
  {
    const host = {
      ...env,
      permissions: [...env.permissions, 'preview', 'edit'],
      read: async (file) => {
        assert.equal(file, 'forge.json')
        return JSON.stringify(inventoryDocument)
      },
    }
    const file = ['-f', 'forge.json']
    const target = ['context', 'locale.language', '--scope', 'previewJa']
    await success(['inspect', ...target, ...file], host)
    await success(['trace', 'context', 'inventory.remaining', '--scope', 'previewJa', ...file], host)
    await success(['override', ...target, ...file, '--base', '1', '--value', '"en-US"'], host)
    await success(['inherit', ...target, ...file, '--base', '1', '--pass-through'], host)
    await success(['preview', 'context', ...file], host)
    await success(['validate', 'localization', ...file, '--locale', 'en-US'], host)
    const sheet = await success(['export', 'localization', ...file, '--locale', 'en-US'], host)
    await success(['import', 'localization', ...file, '--base', '1', '--sheet', '-'], {
      ...host,
      stdin: async () => JSON.stringify(sheet.value.sheet),
    })
  }
  {
    const file = examples + 'starter.world.json'
    const args = ['-f', file, '--output', 'frame.png', '--dry-run']
    const shot = request([
      'capture',
      'viewport',
      'main',
      ...args,
      '--frame',
      '12',
      '--width',
      '320',
      '--height',
      '180',
    ])
    const stored = request(['capture', 'camera', 'ridge', ...args, '--quality', 'reference'])
    const view = key('capture', 'viewport', 'command'),
      camera = key('capture', 'camera', 'command')
    sample(view, 'path frame', shot, true)
    sample(camera, 'saved camera', stored, true)
    const record = key('record', 'viewport', 'command')
    const clip = request([
      'record',
      'viewport',
      'main',
      '-f',
      file,
      '--duration',
      '10s',
      '--output',
      'preview.mp4',
    ])
    sample(record, 'preview recording', clip, true)
    for (const [name, values, valid] of [
      ['explicit count', { duration: undefined, frame: 0, frames: 12 }, true],
      ['empty interval', { duration: undefined }, false],
      ['zero frames', { duration: undefined, frames: 0 }, false],
      ['ambiguous interval', { frames: 10 }, false],
      ['missing width', { height: 400 }, false],
      ['reference resize', { quality: 'reference', width: 320, height: 180 }, false],
      ['still destination', { output: 'preview.png' }, false],
      ['unrelated camera', { bookmark: 'ridge' }, false],
    ])
      sample(record, name, { ...clip, arguments: { ...clip.arguments, ...values } }, valid)
    for (const [id, base, values] of [
      [view, shot, { height: undefined }],
      [view, shot, { frame: 0, bookmark: 'ridge' }],
      [view, shot, { output: 'missing-extension' }],
      [view, shot, { quality: 'reference' }],
      [camera, stored, { frame: 1 }],
      [camera, stored, { height: 400, width: 300 }],
    ])
      sample(
        id,
        'conflicting capture options',
        { ...base, arguments: { ...base.arguments, ...values } },
        false,
      )
    sample(view, 'unavailable viewport', { ...shot, resource: { ...shot.resource, id: 'left' } }, false)
  }
  {
    const name = key('render', 'soundscape', 'command')
    const base = request([
      'render',
      'soundscape',
      '-f',
      examples + 'valley.audioGraph.yaml',
      '--input',
      examples + 'valley.levels.yaml',
      '--frames',
      '32768',
      '--fade-at',
      '580ms',
      '--fade-duration',
      '80ms',
    ])
    sample(name, 'offline audio request', base, true)
    const invalid = structuredClone(base)
    delete invalid.arguments.fadeAt
    sample(name, 'duration has no fade start', invalid, false)
    for (const other of [{ frames: 65537 }, { channels: 3 }, { sampleRate: 0 }])
      sample(
        name,
        'unsupported offline format',
        { ...base, arguments: { ...base.arguments, ...other } },
        false,
      )
  }
  {
    const form = ['-f', examples + 'harbor.schemaSet.yaml']
    const source = 'dusk.arrangement.json'
    const suggestions = await success(
      ['complete', 'source', '-f', source, '--offset', '1', '--schemas', form[1]],
      {
        ...env,
        read: async (file) => (file === source ? '{}' : env.read(file)),
      },
    )
    assert.deepEqual(
      suggestions.value.map((item) => item.label),
      ['kind', 'version', 'id', 'parts'],
    )
    const score = await success([
      'diagnose',
      'source',
      '-f',
      examples + 'port.music.yaml',
      '--schemas',
      form[1],
    ])
    assert.equal(score.value.valid, true)
    const raw = await success(['compile', 'schema-set'])
    assert.ok(raw.value.parts.length > 0)
    const checked = await success(['validate', 'schema-set', ...form])
    const view = await success(['inspect', 'schema-set', ...form])
    await success(['explain', 'schema-set', ...form])
    assert.equal(view.value.schemas.entries.length, checked.value.entries)
    const span = await success(['resolve', 'document-type', 'arrangement', ...form])
    const broken = structuredClone(span)
    broken.value.source.start.offset = -1
    sample(key('resolve', 'document-type', 'response'), 'negative reference offset', broken, false)
    const valid = await success([
      'validate',
      'document-type',
      ...form,
      '--input',
      examples + 'harbor.game.yaml',
    ])
    assert.equal(valid.value.id, 'game')
    await success([
      'validate',
      'document-type',
      'replay',
      '--input',
      examples + 'ferry.replay.json',
      '--pass-through',
    ])
    const missing = request(['validate', 'document-type', ...form, '--input', 'day.game.json'])
    delete missing.arguments.input
    sample(key('validate', 'document-type', 'command'), 'missing validation operand', missing, false)
    const entry = await success(['get', 'document-type', 'arrangement', ...form])
    const query = await success([
      'query',
      'document-type',
      ...form,
      '--filename',
      'theme.arrangement.json',
    ])
    assert.deepEqual(query.value, entry.value)
    const schema = await success(['export', 'document-type', 'arrangement', ...form])
    assert.equal(schema.value.properties.kind.const, 'music')
    await success(['create', 'schema-set', 'Deck', '--base', 'standard'])
    await success(['compose', 'schema-set', ...form, '--remove', 'arrangement'])
    const alias = await success(['create', 'document-type', 'arrangement', '--key', 'music'])
    const ref = await success(['export', 'document-type', 'arrangement', ...form, '--emit', 'reference'])
    assert.deepEqual(ref.value, alias.value)
    const malformed = structuredClone(ref)
    delete malformed.value.key
    sample(key('export', 'document-type', 'response'), 'reference without validator', malformed, false)
    const conflict = request(['compose', 'schema-set', ...form, '--remove', 'music'])
    conflict.arguments.with = 'other.json'
    sample(key('compose', 'schema-set', 'command'), 'remove and append types', conflict, false)
    const invalid = request(['query', 'document-type', ...form, '--tag', 'music'])
    delete invalid.arguments.tag
    sample(key('query', 'document-type', 'command'), 'missing document hint', invalid, false)
    const bad = structuredClone(view)
    bad.value.schemas.entries[0].source = ['parts', -1]
    sample(key('inspect', 'schema-set', 'response'), 'negative type location', bad, false)
  }
  {
    const manifest = {
      kind: 'everlight.project',
      version: 1,
      id: 'forest',
      name: '숲',
      entrypoints: { world: 'levels/.north/forest.YAML' },
      dependencies: { '@forest/wind': '1.0.0' },
      workspaces: ['scene.json'],
    }
    const report = await success(['validate', 'project', '-f', 'forest/everlight.project.json'], {
      ...env,
      read: async (file) =>
        file.endsWith('everlight.project.json')
          ? JSON.stringify(manifest)
          : file.endsWith('scene.json')
            ? '{}'
            : env.read('examples/studio/worlds/01-boreal.json'),
    })
    const invalid = [
      { name: '  ' },
      ...[
        '\u00a0',
        '\u1680',
        '\u2000',
        '\u200a',
        '\u2028',
        '\u2029',
        '\u202f',
        '\u205f',
        '　',
        '\ufeff',
      ].map((name) => ({ name })),
      { dependencies: { ' ': '1' } },
      { dependencies: { a: ' ' } },
      { workspaces: ['..//a.yaml'] },
      ...[
        '../forest.json',
        'worlds/../forest.yaml',
        './forest.json',
        'worlds//forest.YML',
        '/absolute.json',
        'C:\\forest.yaml',
        'file.bin',
      ].map((world) => ({ entrypoints: { world } })),
    ]
    for (const bad of invalid)
      sample(
        key('validate', 'project', 'response'),
        'rejected manifest ' + JSON.stringify(bad),
        { ...report, value: { valid: true, manifest: { ...manifest, ...bad } } },
        false,
      )
  }
  const finalTick = 9007112854740991
  {
    const move = [{ at: 0.25, event: 'move', value: finalTick - 1 }]
    const host = { ...env, stdin: async () => JSON.stringify(move) }
    const source = ['-f', examples + 'bell.game.yaml', '--replay', '-']
    const seek = ['--tick', String(finalTick - 1)]
    const snapshot = await success(
      ['create', 'snapshot', ...source, '--tick', String(finalTick - 2)],
      host,
    )
    const reopened = await success(['inspect', 'snapshot', '--stdin', ...seek], {
      ...env,
      stdin: async () => JSON.stringify(snapshot.value),
    })
    const restore = { ...env, stdin: async () => JSON.stringify(snapshot.value) }
    const sampleTime = async (command) => {
      const response = await success([...command, '--stdin', ...seek], restore)
      assert.equal(response.value.tick, finalTick - 1)
      const rejected = request([...command, '--stdin', ...seek, '--at', '1s'])
      sample(
        key(rejected.verb, rejected.resource.kind, 'command'),
        'mutually exclusive times',
        rejected,
        false,
      )
      return response.value
    }
    const bell = await sampleTime(['inspect', 'entity', 'Bell'])
    assert.equal(bell.outputs[0].value, finalTick - 1)
    await sampleTime(['get', 'entity'])
    const timers = await sampleTime(['get', 'timer'])
    assert.equal(timers.matched, 0)
    const timer = await sampleTime(['inspect', 'timer', 'Bell#notify'])
    assert.equal(timer.due, null)
    const fromGame = ['-f', scout[4], '--replay', scout[6], '--tick', '5500000']
    for (const [kind, file, expected] of [
      ['formula', 'scout.formula.yaml', 12.5],
      ['predicate', 'cold.predicate.yaml', true],
    ]) {
      const obs = await success(['query', kind, 'Scout', '--expression', examples + file, ...fromGame])
      assert.equal(obs.value.tick, 5500000)
      assert.equal(obs.value.value, expected)
    }
    {
      const pipe = (value) => ({ ...env, stdin: async () => JSON.stringify(value) })
      const create = ['create', 'formula']
      for (const args of [
        ['game-time'],
        ['game-tick'],
        ['ref', 'health', '--via', 'guard'],
        ['payload', 'after'],
        ['sine', '1s', '--phase', '-0.25'],
        ['literal', '--value', '0'],
      ])
        await success([...create, ...args])
      const speed = (await success([...create, 'ref', 'speed'])).value
      const remaining = ['compose', 'formula', 'remaining-ticks', '--stdin']
      const due = ['create', 'predicate', 'ready', '--stdin']
      const whole = ['create', 'predicate', 'safe-integer', '--stdin']
      const afford = ['create', 'predicate', 'affords', '--stdin']
      const price = ['--with', examples + 'scout.formula.yaml']
      const zero = ['--value', '0']
      for (const argv of [remaining, due, whole, [...afford, ...zero], [...afford, ...price]])
        await success(argv, pipe(speed))
      for (const argv of [
        ...[remaining, due, whole].flatMap((args) => [
          [...args, ...zero],
          [...args, ...price],
        ]),
        afford,
        [...afford, ...price, ...zero],
      ]) {
        const bad = request(argv)
        assert.equal((await execute(bad, pipe(speed), registry)).ok, false)
        sample(key(bad.verb, bad.resource.kind, 'command'), argv.join(' '), bad, false)
      }
      const scaled = await success(
        ['compose', 'formula', 'multiply', '--stdin', '--value', '2'],
        pipe(speed),
      )
      await success(['compose', 'formula', 'square-root', '--stdin'], pipe(scaled.value))
      await success(['validate', 'formula', '--stdin', '--pass-through'], pipe(scaled.value))
      const cold = await success(
        ['create', 'predicate', 'below', '--stdin', '--value', '4'],
        pipe(speed),
      )
      const ready = await success(['compose', 'predicate', 'not', '--stdin'], pipe(cold.value))
      await success(['compose', 'predicate', 'or', '--stdin'], pipe([cold.value, ready.value]))
      await success(['validate', 'predicate', '--stdin', '--pass-through'], pipe(ready.value))
      const plain = await success(
        ['query', 'predicate', 'Scout', ...fromGame, '--expression', '-', '--emit', 'value'],
        pipe(ready.value),
      )
      assert.equal(plain.value, false)
      await success(
        ['query', 'formula', 'Scout', ...fromGame, '--expression', '-', '--emit', 'value'],
        pipe(scaled.value),
      )
      for (const [argv, label] of [
        [[...create, 'game-time', '--phase', '0'], 'phase without sine'],
        [[...create, 'ref'], 'missing reference'],
        [['compose', 'formula', 'divide', '--stdin'], 'missing denominator'],
        [
          ['create', 'predicate', 'equals', '--stdin', '--with', 'speed.json', '--value', '0'],
          'two operands on right',
        ],
        [['compose', 'predicate', 'not', '--stdin', '--with', 'cold.json'], 'extra predicate to negate'],
      ]) {
        const bad = request(argv)
        sample(key(bad.verb, bad.resource.kind, 'command'), label, bad, false)
      }
    }
    const route = await success([
      'query',
      'route',
      'Drone',
      '-f',
      examples + 'depot.domain.yaml',
      '--navigation',
      examples + 'home.navigate.yaml',
      '--tick',
      '0',
    ])
    assert.equal(route.value.tick, 0)
    for (const verb of ['simulate', 'replay']) {
      const result = await success([verb, 'game', ...source, ...seek], host)
      assert.deepEqual(reopened.value.outputs, result.value.outputs)
      assert.equal(result.value.tick, finalTick - 1)
    }
    for (const [verb, kind] of [
      ['create', 'snapshot'],
      ['inspect', 'snapshot'],
      ['simulate', 'game'],
      ['replay', 'scenario'],
    ]) {
      for (const bad of [
        ['--tick', '-1'],
        ['--tick', '1.25'],
        ['--tick', String(finalTick + 1)],
        ['--tick', '0', '--at', '0s'],
      ]) {
        sample(
          key(verb, kind, 'command'),
          'invalid exact time ' + bad.join(' '),
          request([verb, kind, '--stdin', ...bad]),
          false,
        )
      }
    }
    const late = await success([
      'simulate',
      'game',
      '-f',
      examples + 'stopwatch.game.yaml',
      '--clock',
      'works/expedition.clock.yaml',
      ...seek,
    ])
    assert.equal(late.value.clockError.code, 'clock.range')
  }
  const timer = ['step', 'session', 'stopwatch']
  for (const value of [0, finalTick - 1, finalTick, finalTick + 1, -1, 1.5])
    sample(
      key('step', 'session', 'command'),
      'integer tick ' + value,
      request([...timer, '--tick', String(value)]),
      value >= 0 && value <= finalTick && Number.isInteger(value),
    )
  sample(key('step', 'session', 'command'), 'missing time', request(timer), false)
  for (const verb of ['create', 'step'])
    sample(
      key(verb, 'session', 'command'),
      'ambiguous time',
      request([verb, 'session', 'stopwatch', '--tick', '0', '--at', '0s']),
      false,
    )
  const scoutDoc = JSON.parse(
    await readFile(join(root, 'packages/cli/examples/inspect-scout.command.json'), 'utf8'),
  )
  sample(key('inspect', 'entity', 'command'), 'proposal example', scoutDoc, true)
  sample(
    key('inspect', 'entity', 'command'),
    'accepted alias',
    { ...scoutDoc, resource: { ...scoutDoc.resource, kind: 'ent' } },
    true,
  )
  sample(
    key('inspect', 'entity', 'command'),
    'extra context revision',
    { ...scoutDoc, context: { ...scoutDoc.context, expectedRevision: 'initial' } },
    false,
  )
  const status = await success(scout)
  {
    const list = ['get', 'boosts', '-f', scout[4], '--replay', scout[6], '--tick', '5499999']
    const layers = await success([...list, '--target', 'Scout.insulation'])
    const active = layers.value.items[0]
    assert.equal(active.amount, 20)
    assert.equal(active.end, 5.5)
    for (const [field, bad] of [
      ['pulse', 1],
      ['target', 'insulation'],
      ['owner', null],
      ['amount', '20'],
    ]) {
      const row = { ...active, [field]: bad }
      const invalid = structuredClone(layers)
      invalid.value.items = [row]
      sample(key('get', 'boost', 'response'), 'invalid layer ' + field, invalid, false)
      const entity = structuredClone(status)
      entity.value.status.boosts = [row]
      sample(key('inspect', 'entity', 'response'), 'invalid entity layer ' + field, entity, false)
    }
    const invalid = request([...list, '--entity', 'Scout', '--target', 'Scout.insulation'])
    assert.equal((await execute(invalid, env, registry)).ok, false)
    sample(key('get', 'boost', 'command'), 'two target selectors', invalid, false)
  }
  {
    const args = ['inspection', '-f', examples + 'scout.inspector.yaml']
    const response = [...args, '--input', '-']
    const host = { ...env, stdin: async () => JSON.stringify(status) }
    const checked = await success(['validate', ...args])
    assert.equal(checked.value.rows, 2)
    const ir = await success(['compile', ...args])
    await success(['compile', ...args, '--emit', 'rows'])
    await success(['compile', ...args, '--emit', 'steps'])
    const rows = await success(['inspect', ...response], host)
    const selected = await success(['query', ...response, '--row', 'speed'], host)
    const history = await success(['explain', ...response], host)
    assert.deepEqual(rows.value.inspection.values[1], selected.value)
    assert.deepEqual(rows.value.inspection.values, history.value.values)
    const existing = (await success(['get', 'readouts', ...args.slice(1)])).value
    assert.deepEqual((await success(['export', 'readout', 'heat', ...args.slice(1)])).value, existing[0])
    const selector = [
      'create',
      'readout',
      'speed',
      '--label',
      '속도',
      '--path',
      '["value","status","values","speed"]',
      '--suffix',
      ' m/s',
    ]
    const speed = await success(selector)
    await success([
      'create',
      'readout',
      'heat',
      '--label',
      '보온',
      '--content',
      JSON.stringify(existing[0].content),
    ])
    const fromSpeed = { ...env, stdin: async () => JSON.stringify(speed.value) }
    const authored = await success(['create', 'inspection', 'Walk', '--with', '-'], fromSpeed)
    assert.deepEqual(authored.value.parts, [speed.value])
    await success(['create', 'inspection', 'Rock', '--base', 'surface'])
    const replaced = await success(['compose', ...args, '--replace', '-'], fromSpeed)
    assert.deepEqual(replaced.value.parts.at(-1).row, speed.value)
    await success(['compose', ...args, '--remove', 'speed'])
    const both = request(selector)
    both.arguments.content = ['unrelated']
    sample(key('create', 'readout', 'command'), 'ambiguous content', both, false)
    const oversized = request(selector)
    oversized.arguments.prefix = 'x'.repeat(4097)
    sample(key('create', 'readout', 'command'), 'excessively long prefix', oversized, false)
    const noSelection = request(['compose', ...args, '--remove', 'heat'])
    delete noSelection.arguments.remove
    sample(key('compose', 'inspection', 'command'), 'no operation', noSelection, false)
    const illegal = structuredClone(speed)
    illegal.value.content[0].path = []
    sample(key('create', 'readout', 'response'), 'empty selector', illegal, false)
    const invalidPart = structuredClone(ir)
    invalidPart.value.parts[0].parts[0].content[0].path[0] = -1
    sample(
      key('compile', 'inspection', 'response'),
      'negative selector in a nested tool',
      invalidPart,
      false,
    )
    const badLocation = structuredClone(history)
    badLocation.value.steps[3].previous.start.line = 0
    sample(key('explain', 'inspection', 'response'), 'invalid previous span', badLocation, false)
    const wrongReading = structuredClone(selected)
    wrongReading.value.value = 1
    sample(key('query', 'inspection', 'response'), 'non-text reading', wrongReading, false)
  }
  const rule = await success(['explain', 'rule', 'Scout#1', '-f', scoutDoc.arguments.file])
  assert.deepEqual(rule.value.watches, ['Scout.warmth'])
  await success(['get', 'rules', '-f', scoutDoc.arguments.file])
  sample(
    key('explain', 'rule', 'response'),
    'non-address in watches',
    { ...rule, value: { ...rule.value, watches: [true] } },
    false,
  )
  for (const [field, bad] of [
    ['detailReads', [false]],
    ['bindings', [{ id: 'batch', path: ['effects', 0], uses: [true] }]],
    ['reported', [{ id: 'size', path: [], handler: [], optional: 1 }]],
    ['failures', [{ code: 'desk.closed' }]],
    ['handlers', [{ code: 'desk.closed', path: [], kind: 'other' }]],
  ])
    sample(
      key('explain', 'rule', 'response'),
      'invalid ' + field,
      { ...rule, value: { ...rule.value, [field]: bad } },
      false,
    )
  assert.equal(status.value.status.values.speed, 3.2)
  sample(
    key('inspect', 'entity', 'response'),
    'an invalid success value',
    { ...status, value: 0 },
    false,
  )
  const story = await success(['compile', 'scenario', '-f', examples + 'fall.scenario.yaml'])
  sample(
    key('compile', 'scenario', 'response'),
    'invalid compiled clock',
    { ...story, value: { ...story.value, clock: 0 } },
    false,
  )
  await success(['simulate', 'scenario', '-f', examples + 'fall.scenario.yaml', '--at', '1s'])
  await success(['inspect', 'elevation', 'stokksnes'])
  await success([
    'export',
    'elevation',
    'stokksnes',
    '--column',
    '508',
    '--row',
    '380',
    '--columns',
    '9',
    '--rows',
    '9',
  ])
  await success(['inspect', 'field', '-f', examples + 'ridge.air.json'])
  await success(['create', 'point', 'Ridge', '--unit', 'm', '--x', '5', '--z', '2'])
  const grid = await success(['export', 'field', '-f', examples + 'ridge.air.json', '--emit', 'lattice'])
  const station = await success([
    'create',
    'lattice',
    'Ridge',
    '--unit',
    'm',
    '--x',
    JSON.stringify(grid.value.x),
    '--z',
    JSON.stringify(grid.value.z),
  ])
  assert.deepEqual(station.value, grid.value)
  await success([
    'query',
    'field',
    '-f',
    examples + 'ridge.air.json',
    '--point',
    examples + 'ridge.point.json',
    '--emit',
    'measure',
  ])
  {
    const args = [
      'create',
      'change',
      '--store',
      'Sword.Stock.info.note',
      '--value',
      'null',
      '--at-revision',
      '7',
    ]
    const link = ['create', 'change', '--require-link', 'inventory', '--from', 'S', '--to', 'B']
    const owner = await success(link)
    assert.deepEqual(owner.value, [{ kind: 'requireLink', id: 'S', relation: 'inventory', to: 'B' }])
    const stored = await success(args)
    assert.equal(stored.value[1].value, null)
    const composed = await success(['compose', 'changes', '-f', 'guard.json', '--with', '-'], {
      ...env,
      read: async () => JSON.stringify(stored.value[0]),
      stdin: async () => JSON.stringify(stored.value.slice(1)),
    })
    assert.deepEqual(composed.value, stored.value)
    for (const [reason, options] of [
      ['missing owner', link.slice(0, -2)],
      ['two sources for a guard', [...link, '--stdin']],
      ['orphan endpoint', [...args, '--from', 'A']],
      ['guard and write', [...args, ...link.slice(2)]],
      ['typed value missing', args.slice(0, 4)],
      ['unqualified field', ['create', 'change', '--store', 'Stock', '--value', 'false']],
      ['file plus store', [...args, '-f', 'bad.json']],
      ['invalid revision', [...args.slice(0, -1), '0']],
      ['standalone value', ['create', 'change', '--stdin', '--value', 'false']],
    ])
      sample(key('create', 'change', 'command'), reason, request(options), false)
    const invalid = structuredClone(composed)
    delete invalid.value[1].target.entity
    sample(key('compose', 'change', 'response'), 'missing owner in the stored field', invalid, false)
  }
  const started = await success([
    'create',
    'component',
    'started',
    '--initial',
    '0',
    '--min',
    '0',
    '--max',
    '1',
  ])
  assert.deepEqual(started.value.bounds, { min: 0, max: 1 })
  const radius = await success([
    'create',
    'component',
    'radius',
    '--expression',
    examples + 'ripple.elapsed.yaml',
  ])
  assert.equal(radius.value.kind, 'derive')
  {
    const input = (value) => ({ ...env, stdin: async () => JSON.stringify(value) })
    const shape = {
      type: 'struct',
      fields: {
        current: { type: 'number', default: 100, min: 0 },
        nested: { type: 'struct', fields: { order: { type: 'integer', default: 1 } } },
      },
    }
    const health = await success(['create', 'component', 'Health', '--type', '-'], input(shape))
    assert.deepEqual(health.value, { kind: 'data', id: 'Health', schema: shape })
    const layer = await success(['create', 'values', 'Health', '--stdin'], input({ current: 120 }))
    assert.deepEqual(layer.value, { kind: 'values', component: 'Health', value: { current: 120 } })
    const invalid = structuredClone(health)
    invalid.value.schema.fields.nested.fields.order.min = 'zero'
    sample(key('create', 'component', 'response'), 'typed nested field minimum', invalid, false)
    const base = { kind: 'entity', id: 'Character', components: [health.value], rules: [] }
    const added = await success(['compose', 'entity', 'Rowan', '-f', 'base.json', '--with', '-'], {
      ...input(layer.value),
      read: async (name) => {
        assert.equal(name, 'base.json')
        return JSON.stringify(base)
      },
    })
    assert.deepEqual(added.value.values, { Health: { current: 120 } })
    const village = {
      version: 1,
      types: { Health: shape },
      entities: [
        {
          kind: 'entity',
          id: 'Rowan',
          components: [{ kind: 'data', id: 'Health' }],
          rules: [],
          values: added.value.values,
        },
      ],
      systems: [],
      queries: [{ kind: 'query', id: 'Living', requires: ['Health'] }],
    }
    const page = await success(
      ['get', 'entities', '--stdin', '--named', 'Living', '--select', 'Health.current'],
      input(village),
    )
    assert.deepEqual(page.value.items, [{ id: 'Rowan', values: { 'Health.current': 120 } }])
    const field = await success(
      ['inspect', 'component', 'Rowan.Health.nested.order', '--stdin'],
      input(village),
    )
    assert.equal(field.value.fields[0].value, 1)
    assert.equal(field.value.fields[0].initial, 1)
    assert.deepEqual(field.value.fields[0].ref.path, ['nested', 'order'])
    for (const [label, mutate] of [
      ['field has no owner', (item) => delete item.ref.entity],
      [
        'bad field reference',
        (item) => {
          item.ref.path = ['nested.order']
        },
      ],
      [
        'invalid linked type',
        (item) => {
          item.schema.default = 'wrong'
        },
      ],
      ['missing input origins', (item) => delete item.inputs],
    ]) {
      const invalid = structuredClone(field)
      mutate(invalid.value.fields[0])
      sample(key('inspect', 'component', 'response'), label, invalid, false)
    }
    const selections = ['create', 'trials', 'raid', '--game', 'rowan.json', '--stdin', '--signals']
    const trial = await success(
      [...selections, '["Rowan.Health.current","Rowan.Health.nested.order"]'],
      {
        ...input({ through: 0 }),
        read: async () => JSON.stringify(village),
      },
    )
    assert.deepEqual(trial.value.signals[1].path, ['nested', 'order'])
    for (const address of ['Rowan', 'Rowan.Health..order', 'Rowan.Health.nested.1']) {
      sample(
        key('create', 'trials', 'command'),
        'invalid trial field ' + address,
        request([...selections, JSON.stringify([address])]),
        false,
      )
    }
    const malformed = structuredClone(page)
    malformed.value.query.select[0].path = ['bad.name']
    sample(key('get', 'entity', 'response'), 'invalid path token', malformed, false)
  }
  await success(['export', 'component', 'Scout.speed', '-f', scoutDoc.arguments.file])
  for (const [label, argv] of [
    ['no initial state', ['create', 'component', 'radius']],
    ['typed and stored', ['create', 'component', 'Health', '--type', '-', '--initial', '1']],
    ['typed and derived', ['create', 'component', 'Health', '--type', '-', '--expression', 'x.json']],
    ['bounds on type', ['create', 'component', 'Health', '--type', '-', '--min', '0', '--max', '1']],
    [
      'conflicting sources',
      ['create', 'component', 'radius', '--initial', '0', '--expression', 'x.json'],
    ],
    ['qualified local name', ['create', 'component', 'Ring.radius', '--initial', '0']],
    ['unqualified lookup', ['export', 'component', 'speed', '-f', scoutDoc.arguments.file]],
  ])
    sample(key(argv[0], 'component', 'command'), label, request(argv), false)
  {
    const source = (await env.read(examples + 'bakery.game.yaml'))
      .replace('id: flour', 'id: meal')
      .replace('id: starter', 'id: culture')
    const host = { ...env, stdin: async () => source }
    const issue = await execute(request(['compile', 'game', '--stdin']), host, registry)
    assert.equal(issue.ok, false)
    const keyName = key('compile', 'game', 'response')
    sample(keyName, 'six independent sites', issue, true)
    const reviewed = await success(['diagnose', 'source', '--stdin'], host)
    assert.deepEqual(reviewed.value.diagnostics, issue.locations)
    const explanation = await success(['explain', 'error', '--stdin'], {
      ...env,
      stdin: async () => JSON.stringify(issue),
    })
    const entry = explanation.value.diagnostics[0]
    assert.equal(entry.references.total, 6)
    const long = 'a'.repeat(64)
    for (const [subject, valid] of [
      ['A.B.C', true],
      [Array(34).fill(long).join('.'), true],
      [Array(35).fill('x').join('.'), false],
      ['A.' + long + 'x', false],
    ]) {
      const nested = structuredClone(issue)
      const reference = nested.locations[0].reference
      reference.examples[0].subject = subject
      assert.equal(referenceSiteSchema.safeParse(reference).success, valid)
      sample(keyName, 'reference subject ' + subject.length, nested, valid)
      const target = request(['get', 'boosts', '-f', scout[4], '--target', subject])
      assert.equal(signalKeySchema.safeParse(subject).success, valid)
      sample(key('get', 'boost', 'command'), 'target ' + subject.length, target, valid)
      for (const verb of ['inspect', 'explain']) {
        const scoped = request([verb, 'component', subject, '-f', scout[4]])
        sample(key(verb, 'component', 'command'), 'resource id ' + subject.length, scoped, valid)
      }
    }
    for (const [label, change] of [
      ['no rows', (v) => (v.reference.affected = 0)],
      ['unknown access', (v) => (v.reference.access = 'execute')],
      ['empty field path token', (v) => (v.reference.examples[0].subject = 'A.B..C')],
      ['too many reasons', (v) => (v.reference.examples = Array(3).fill(v.reference.examples[0]))],
      ['false incomplete flag', (v) => (v.referenceIncomplete = false)],
    ]) {
      const bad = structuredClone(issue)
      change(bad.locations[0])
      sample(keyName, label, bad, false)
    }
    const excessive = structuredClone(explanation)
    excessive.value.diagnostics[0].references.sites = Array(201).fill(entry.references.sites[0])
    sample(key('explain', 'error', 'response'), 'beyond the diagnostic limit', excessive, false)
  }
  {
    const file = examples + 'archery.scenario.yaml'
    const source = await env.read(file)
    const args = [
      'source',
      '-f',
      file,
      '--plugins',
      examples + 'archery.plugins.yaml',
      '--offset',
      String(source.indexOf('actor: Ranger') + 'actor: '.length),
    ]
    const names = await success(['complete', ...args])
    const definition = await success(['resolve', ...args])
    assert.deepEqual(
      names.value.map((item) => item.label),
      ['Ranger'],
    )
    assert.deepEqual(definition.value[0].path, ['compose', 0, 'options', 'id'])
    const byPath = await success([
      'resolve',
      ...args.slice(0, -2),
      '--path',
      '["compose",3,"options","actor"]',
    ])
    assert.deepEqual(byPath.value, definition.value)
    const selector = ['source', '-f', file, '--path', JSON.stringify(byPath.value[0].path)]
    const original = await success(['inspect', ...selector])
    const token = await success(['export', ...selector, '--pass-through'])
    assert.equal(original.value.text, token.value)
    for (const badArgs of [
      ['resolve', 'source', '-f', file],
      ['resolve', ...args, '--path', '[]'],
      ['resolve', 'source', '-f', file, '--path', '[false]'],
      ['export', 'source', '-f', file, '--path', '[-1]'],
      ['inspect', 'source', '-f', file, '--path', '[0.5]'],
    ]) {
      const bad = request(badArgs)
      sample(key(bad.verb, 'source', 'command'), badArgs.join(' '), bad, false)
    }
    const invalid = structuredClone(definition)
    invalid.value[0].start = -1
    sample(key('resolve', 'source', 'response'), 'negative definition offset', invalid, false)
    const plugins = ['--plugins', examples + 'archery.plugins.yaml']
    const early = source.replace('at: 250ms', 'at: 249.999ms')
    const attempt = request(['simulate', 'scenario', ...plugins, '--at', '625ms', '--stdin'])
    const denied = await execute(attempt, { ...env, stdin: async () => early }, registry)
    assert.equal(denied.ok, false)
    assert.deepEqual(denied.locations[0].details, { readyAt: 250000, remainingTicks: 1 })
    const shotResponse = key('simulate', 'scenario', 'response')
    sample(shotResponse, 'captured denial', denied, true)
    const explained = await success(['explain', 'error', '--stdin'], {
      ...env,
      stdin: async () => JSON.stringify(denied),
    })
    assert.deepEqual(explained.value.locations, denied.locations)
    for (const [label, details] of [
      ['string value', { cost: 'secret' }],
      ['invalid name', { 'not.a.field': 1 }],
      ['too many details', Object.fromEntries(Array.from({ length: 33 }, (_, i) => ['field' + i, i]))],
    ]) {
      const mutation = structuredClone(denied)
      mutation.locations[0].details = details
      sample(shotResponse, label, mutation, false)
    }
    const all = (await success(['export', 'calls', '-f', file])).value
    const arrow = (await success(['export', 'call', '3', '-f', file])).value
    const host = (raw) => ({ ...env, stdin: async () => JSON.stringify(raw) })
    const built = await success(['create', 'call', 'strike', '--stdin', ...plugins], host(arrow.options))
    assert.deepEqual(built.value, arrow)
    const combined = await success(['compose', 'calls', '-f', 'first.json', '--with', '-', ...plugins], {
      ...host(all.slice(1)),
      read: async (path) => (path === 'first.json' ? JSON.stringify(all[0]) : env.read(path)),
    })
    assert.deepEqual(combined.value, all)
    const compile = ['compile', 'calls', '--stdin', ...plugins]
    const group = await success(compile, host(all))
    const gameParts = await success([...compile, '--emit', 'fragments'], host(all))
    assert.equal(gameParts.value[3].kind, 'system')
    const badGroup = structuredClone(group)
    badGroup.value.compose = []
    sample(key('compile', 'call', 'response'), 'empty composition', badGroup, false)
    sample(
      key('export', 'call', 'command'),
      'non-index selector',
      request(['export', 'call', 'Ranger', '-f', file]),
      false,
    )
  }
  {
    const against = ['--game', examples + 'cargo.game.yaml']
    const inbound = ['--event', 'receive', '--entity', 'West', '--value', '{"crates":3,"kg":2.5}']
    const note = (await success(['create', 'message', ...inbound, ...against])).value
    const host = { ...env, stdin: async () => JSON.stringify(note) }
    await success(['validate', 'message', '--stdin', ...against], host)
    const packed = await success(['create', 'batch', '--stdin', ...against], host)
    assert.deepEqual(packed.value, (await success(['create', 'batch', ...inbound, ...against])).value)
    const replay = { ...env, stdin: async () => JSON.stringify(packed.value) }
    assert.deepEqual((await success(['export', 'message', '0', '--stdin'], replay)).value, note)
    for (const flags of [
      [],
      ['--stdin', '--event', 'adjust'],
      ['--stdin', '--entity', 'East'],
      ['--stdin', '-f', 'order.json'],
      ['--event', 'adjust', '--input-format', 'json'],
    ]) {
      sample(
        key('create', 'batch', 'command'),
        'ambiguous or missing message ' + flags.join(' '),
        request(['create', 'batch', ...flags]),
        false,
      )
    }
  }
  {
    const game = parseYaml(await env.read(examples + 'cargo.game.yaml'))
    const host = { ...env, stdin: async () => JSON.stringify(game) }
    for (const mode of ['broadcast', 'targeted']) {
      if (mode === 'targeted')
        for (const rule of game.systems[0].rules) rule.trigger = targeted(rule.trigger)
      const plan = compileGame(game)
      for (const event of ['receive', 'adjust']) {
        const id = ['message', mode, event].join('_')
        const schema = await success(
          ['describe', 'event', event, '--stdin', '--emit', 'message-schema'],
          host,
        )
        await saveSchema(id, schema.value)
        const load = { crates: 3, kg: 2.5 }
        const run = plan.prepare()
        try {
          for (const entity of [undefined, 'East', 'West', 'Lost'])
            for (const value of [
              undefined,
              0,
              1,
              -1,
              load,
              { crates: 24, kg: 40 },
              { kg: 2 },
              { ...load, crates: 1.5 },
              { ...load, kg: 0.125 },
              { ...load, extra: 0 },
            ]) {
              const item = {
                event,
                ...(entity !== undefined && { entity }),
                ...(value !== undefined && { value }),
              }
              sample(id, JSON.stringify(item), item, run.trySend(event, value, entity).ok)
            }
        } finally {
          run.dispose()
        }
        const valid = { event, entity: 'East', value: event === 'receive' ? load : 1 }
        sample(id, 'wrong event', { ...valid, event: 'other' }, false)
        sample(id, 'scheduled message', { ...valid, at: 0 }, false)
      }
    }
  }
  {
    const fieldArgs = ['create', 'event-field', 'take', '--type', 'integer', '--min', '1', '--max', '9']
    const takeField = (await success(fieldArgs)).value
    sample(
      key('create', 'event-field', 'command'),
      'fractional integer bound',
      request([...fieldArgs.slice(0, -1), '9.5']),
      false,
    )
    const mark = (await success(['create', 'trigger', 'event', 'jump'])).value
    const target = ['--target', 'required']
    const direct = await success(['create', 'trigger', 'event', 'jump', ...target])
    const composed = await success(['compose', 'trigger', '--stdin', ...target], {
      ...env,
      stdin: async () => JSON.stringify(mark),
    })
    assert.deepEqual(composed.value, direct.value)
    sample(
      key('create', 'trigger', 'command'),
      'timers cannot have recipients',
      request(['create', 'trigger', 'at', '1s', ...target]),
      false,
    )
    sample(
      key('compose', 'trigger', 'command'),
      'no fields or target',
      request(['compose', 'trigger', '--stdin']),
      false,
    )
    const typedEvent = await success(['compose', 'trigger', '-f', 'jump.json', '--with', '-'], {
      ...env,
      read: async () => JSON.stringify(mark),
      stdin: async () => JSON.stringify(takeField),
    })
    assert.deepEqual(typedEvent.value.fields, [takeField])
    await success(['create', 'trigger', 'frequency', '--count', '3', '--window', '2s'])
    sample(
      key('create', 'trigger', 'command'),
      'frequency needs a count',
      request(['create', 'trigger', 'frequency']),
      false,
    )
    sample(
      key('create', 'trigger', 'command'),
      'only named events have fields',
      request(['create', 'trigger', 'every', '1s', '--fields', '-']),
      false,
    )
  }
  {
    const fromRule = ['export', 'rule', 'Link#physics', '-f', examples + 'fall.scenario.yaml']
    const sections = {}
    for (const part of ['trigger', 'effects', 'ports'])
      sections[part + '.json'] = (await success([...fromRule, '--emit', part])).value
    const capture = [
      'create',
      'rule',
      'physics',
      '-f',
      'trigger.json',
      '--effects',
      'effects.json',
      '--ports',
      'ports.json',
    ]
    const rebuilt = await success(capture, {
      ...env,
      read: async (file) => JSON.stringify(sections[file]),
    })
    assert.deepEqual(rebuilt.value, (await success(fromRule)).value)
    sample(
      key('create', 'rule', 'command'),
      'local rule name',
      request([...capture.slice(0, 2), 'Link#physics', ...capture.slice(3)]),
      false,
    )
    const ruleFiles = {
      ...env,
      read: async (file) => JSON.stringify(file === 'rule.json' ? rebuilt.value : sections[file]),
    }
    await success(['validate', 'rule', '-f', 'rule.json'], ruleFiles)
    await success(['compose', 'rule', '-f', 'rule.json', '--with', 'effects.json'], ruleFiles)
  }
  {
    const input = (value) => ({ ...env, stdin: async () => JSON.stringify(value) })
    const stock = { kind: 'ref', component: 'grain' }
    const first = await success(['create', 'detail', 'available', '--expression', '-'], input(stock))
    const amount = await success(['create', 'detail', 'required', '--value', '7'])
    const initial = await success(['create', 'reason', 'mill.short', '--with', '-'], input(first.value))
    const why = await success(['compose', 'reason', '-f', 'base.json', '--with', '-'], {
      ...input(amount.value),
      read: async () => JSON.stringify(initial.value),
    })
    const check = await success(
      ['create', 'predicate', 'at-least', '--stdin', '--value', '7'],
      input(stock),
    )
    const checked = await success(['compose', 'effect', 'ensure', '--stdin', '--with', 'check.json'], {
      ...input(why.value),
      read: async () => JSON.stringify(check.value),
    })
    for (const mode of ['reject', 'fail'])
      await success(['compose', 'effect', mode, '--stdin'], input(why.value))
    const bad = structuredClone(checked)
    bad.value.details[0].id = 'invalid.id'
    sample(key('compose', 'effect', 'response'), 'invalid capture name', bad, false)
    const excess = structuredClone(why)
    excess.value.details = Array(33).fill(amount.value)
    sample(key('compose', 'reason', 'response'), 'too many details', excess, false)
    for (const argv of [
      ['create', 'detail', 'grain'],
      ['create', 'detail', 'grain', '--value', '0', '--expression', '-'],
      ['compose', 'effect', 'ensure', '--stdin'],
      ['compose', 'effect', 'reject', '--stdin', '--with', 'check.json'],
      ['compose', 'effect', 'fail', '--stdin', '--with', 'check.json'],
    ]) {
      const cmd = request(argv)
      assert.equal((await execute(cmd, env, registry)).ok, false)
      sample(key(cmd.verb, cmd.resource.kind, 'command'), argv.join(' '), cmd, false)
    }
  }
  {
    const input = (value) => ({ ...env, stdin: async () => JSON.stringify(value) })
    const reported = await success(['create', 'formula', 'reported', 'ordered'])
    await success(['create', 'formula', 'reported', 'ordered', '--value', '0'])
    await success(
      ['create', 'formula', 'reported', 'ordered', '--fallback', '-'],
      input({ kind: 'payload' }),
    )
    const report = await success(
      ['create', 'effect', 'emit', 'missing', '--expression', '-'],
      input(reported.value),
    )
    const handler = ['create', 'handler', 'mill.short', '--stdin']
    const first = await success([...handler, '--kind', 'rejection'], input(report.value))
    const second = await success(handler, input([report.value]))
    const both = await success(['compose', 'handler', '-f', 'first.json', '--with', '-'], {
      ...input(second.value),
      read: async () => JSON.stringify(first.value),
    })
    const body = { kind: 'reject', code: 'mill.short', details: [{ id: 'ordered', value: 7 }] }
    await success(['compose', 'effect', 'recover', '-f', 'body.json', '--with', '-'], {
      ...input(both.value),
      read: async () => JSON.stringify(body),
    })
    const invalid = structuredClone(first)
    invalid.value.effects = []
    sample(key('create', 'handler', 'response'), 'empty recovery body', invalid, false)
    for (const argv of [
      [...handler, '--kind', 'invariant'],
      ['create', 'formula', 'reported'],
      ['create', 'formula', 'reported', 'missing', '--value', '0', '--fallback', '-'],
      ['create', 'formula', 'literal', '--value', '0', '--fallback', 'expr.json'],
      ['compose', 'effect', 'recover', '--stdin'],
    ]) {
      const cmd = request(argv)
      assert.equal((await execute(cmd, env, registry)).ok, false)
      sample(key(cmd.verb, cmd.resource.kind, 'command'), argv.join(' '), cmd, false)
    }
  }
  {
    const input = (value) => ({ ...env, stdin: async () => JSON.stringify(value) })
    const local = ['create', 'formula', 'local']
    const capture = ['compose', 'effect', 'with-value']
    const qty = await success([...local, 'batch'])
    const output = await success(
      ['create', 'effect', 'emit', 'shipped', '--expression', '-'],
      input(qty.value),
    )
    const constant = await success([...capture, 'batch', '--value', '0', '--stdin'], input(output.value))
    const nested = await success([...capture, 'batch', '--expression', 'qty.json', '--stdin'], {
      ...input(output.value),
      read: async () => JSON.stringify(qty.value),
    })
    const outer = await success(
      [...capture, 'batch', '--value', '3', '--stdin'],
      input([nested.value, constant.value]),
    )
    const depot = game(entity('Depot', namedRule('dispatch', when(event('ship'), outer.value))))
    const bound = await success(['explain', 'rule', 'Depot#dispatch', '--stdin'], input(depot))
    assert.deepEqual(
      bound.value.bindings.map((x) => x.uses.length),
      [1, 1, 1],
    )
    for (const argv of [
      local,
      [...local, 'batch', '--value', '0'],
      [...capture, 'batch', '--stdin'],
      [...capture, '--value', '0', '--stdin'],
      [...capture, 'batch', '--stdin', '--expression', 'q.json', '--value', '0'],
      ['compose', 'effect', 'sequence', '--stdin', '--value', '2'],
      ['compose', 'effect', 'parallel', 'batch', '--stdin'],
    ]) {
      const cmd = request(argv)
      assert.equal((await execute(cmd, input(output.value), registry)).ok, false)
      sample(key(cmd.verb, cmd.resource.kind, 'command'), argv.join(' '), cmd, false)
    }
    const broken = structuredClone(outer)
    broken.value.id = 'bad.name'
    sample(key('compose', 'effect', 'response'), 'invalid local declaration id', broken, false)
  }
  {
    const create = ['create', 'boost', 'Cart.speed', '--duration', '3s']
    const base = await success([...create, '--value', '-1'])
    const nested = await success([
      'create',
      'boost',
      'Depot.block.count',
      '--duration',
      '1s',
      '--value',
      '3',
    ])
    assert.deepEqual(nested.value.target, {
      kind: 'ref',
      entity: 'Depot',
      component: 'block',
      path: ['count'],
    })
    await success(
      [
        'create',
        'boost',
        'speed',
        '--via',
        'cart',
        '--duration',
        '2s',
        '--curve',
        'pulse',
        '--expression',
        '-',
      ],
      {
        ...env,
        stdin: async () => JSON.stringify({ kind: 'ref', component: 'force' }),
      },
    )
    const named = ['compose', 'boost', 'mud', '--stdin']
    const host = { ...env, stdin: async () => JSON.stringify(base.value) }
    for (const args of [
      [],
      ['--mode', 'refresh'],
      ['--mode', 'replace', '--owner', 'target'],
      ['--mode', 'stack', '--limit', '2'],
    ])
      await success([...named, ...args], host)
    for (const argv of [
      create,
      [...create, '--value', '0', '--expression', '-'],
      ['create', 'boost', 'Depot.block..count', '--duration', '1s', '--value', '3'],
      [...named, '--mode', 'stack'],
      [...named, '--mode', 'stack', '--limit', '0'],
      [...named, '--limit', '1'],
      [...named, '--mode', 'refresh', '--limit', '2'],
    ]) {
      const cmd = request(argv)
      assert.equal((await execute(cmd, host, registry)).ok, false)
      sample(key(cmd.verb, 'boost', 'command'), argv.join(' '), cmd, false)
    }
    const bad = structuredClone(base)
    bad.value = { kind: 'emit', name: 'speed', value: 1 }
    sample(key('create', 'boost', 'response'), 'other effects are not boosts', bad, false)
  }
  {
    const inputs = { ...env, stdin: async () => JSON.stringify({ kind: 'ref', component: 'fuel' }) }
    const actions = []
    // Allowed masks are independent of the registry conditions below.
    const write = [1, 2, 5, 6]
    const remove = [16, 20]
    for (const [mode, allowed] of Object.entries({
      set: write,
      increment: write,
      emit: [1, 2],
      wait: [0],
      spend: write,
      damage: write,
      cooldown: [8, 12],
      cancel: remove,
      dispel: remove,
    }))
      for (let bits = 0; bits < 32; bits++) {
        const argv = [
          'create',
          'effect',
          mode,
          mode === 'wait' ? '125ms' : 'fuel',
          ...(bits & 1 ? ['--value', '0'] : []),
          ...(bits & 2 ? ['--expression', '-'] : []),
          ...(bits & 4 ? ['--via', 'supply'] : []),
          ...(bits & 8 ? ['--duration', '125ms'] : []),
          ...(bits & 16 ? ['--group', 'mud'] : []),
        ]
        if (allowed.includes(bits)) actions.push((await success(argv, inputs)).value)
        else {
          const command = request(argv)
          assert.equal((await execute(command, inputs, registry)).ok, false)
          sample(key('create', 'effect', 'command'), mode + ' option set ' + bits, command, false)
        }
      }
    const host = { ...env, stdin: async () => JSON.stringify(actions) }
    for (const order of ['parallel', 'sequence', 'atomic', 'ability'])
      await success(['compose', 'effect', order, '--stdin'], host)
    const probability = ['--probability', '0.4']
    const checked = ['--with', examples + 'cold.predicate.yaml']
    for (const p of ['0', '0.4', '1'])
      await success(['compose', 'effect', 'chance', '--stdin', '--probability', p], host)
    for (const mode of ['guard', 'immune-when'])
      await success(['compose', 'effect', mode, '--stdin', ...checked], host)
    for (const suffix of [
      ['guard'],
      ['immune-when'],
      ['chance'],
      ['chance', '--probability', '-0.01'],
      ['chance', '--probability', '1.01'],
      ['guard', ...checked, ...probability],
      ['parallel', ...probability],
    ]) {
      const cmd = request(['compose', 'effect', ...suffix, '--stdin'])
      assert.equal((await execute(cmd, host, registry)).ok, false)
      sample(key('compose', 'effect', 'command'), suffix.join(' '), cmd, false)
    }
    await success(['validate', 'effect', '--stdin'], host)
    await success(['validate', 'effect', '--stdin', '--pass-through'], host)
  }
  {
    await success(['create', 'trigger', 'deadline', 'due', '--via', 'bell'])
    sample(
      key('create', 'trigger', 'command'),
      'an absolute timer cannot follow a relation',
      request(['create', 'trigger', 'at', '1s', '--via', 'bell']),
      false,
    )
    const args = ['-f', examples + 'bell.game.yaml', '--replay', examples + 'bell.replay.json']
    for (const [at, due] of [
      ['400ms', 600000],
      ['500ms', null],
      ['625ms', 750000],
    ]) {
      const read = await success(['inspect', 'timer', 'Bell#notify', ...args, '--at', at])
      assert.equal(read.value.due, due)
      const list = await success(['get', 'timers', ...args, '--at', at])
      assert.equal(list.value.matched, due === null ? 0 : 1)
    }
  }
  {
    const trigger = ['create', 'trigger', 'changed', 'health']
    for (const direction of ['any', 'increase', 'decrease']) {
      const read = await success([...trigger, '--via', 'guard', '--direction', direction])
      assert.equal(read.value.direction, direction)
    }
    for (const args of [
      [...trigger, '--direction', 'less'],
      [...trigger, '--count', '1'],
      ['create', 'trigger', 'deadline', 'due', '--direction', 'any'],
    ]) {
      sample(
        key('create', 'trigger', 'command'),
        'invalid transition ' + args.join(' '),
        request(args),
        false,
      )
    }
    const file = ['-f', examples + 'health.game.yaml']
    const row = await success(['explain', 'rule', 'Panel#hit', ...file])
    assert.deepEqual(row.value.watches, ['Beacon.health'])
    const snapshot = await success([
      'create',
      'snapshot',
      ...file,
      '--replay',
      examples + 'health.replay.json',
      '--tick',
      '500000',
    ])
    const resumed = await success(['inspect', 'snapshot', '--stdin', '--tick', '750000'], {
      ...env,
      stdin: async () => JSON.stringify(snapshot.value),
    })
    assert.deepEqual(
      resumed.value.outputs.map((o) => o.value),
      [5, 0],
    )
  }
  const liftClock = examples + 'lift.playhead.yaml'
  for (const verb of ['validate', 'explain', 'simulate'])
    await success([verb, 'playhead', '-f', liftClock])
  for (const emit of ['game', 'entity', 'position', 'time', 'playing', 'feature'])
    await success(['compile', 'playhead', '-f', liftClock, '--emit', emit])
  const restoredLift = await success([
    'replay',
    'playhead',
    '-f',
    liftClock,
    '--replay',
    examples + 'lift.controls.json',
    '--at',
    '1500ms',
  ])
  assert.equal(restoredLift.value.state.values['Lift.position'], 375000)
  const actionList = (await success(['get', 'controls', '-f', liftClock])).value
  const jumpPart = ['export', 'control', '3', '-f', liftClock, '--emit']
  const scrub = (await success([...jumpPart, 'trigger'])).value
  const destination = (await success([...jumpPart, 'seconds'])).value
  const seek = (
    await success(['create', 'control', 'seek', '--stdin', '--expression', 'position.json'], {
      ...env,
      stdin: async () => JSON.stringify(scrub),
      read: async () => JSON.stringify(destination),
    })
  ).value
  assert.deepEqual(seek, actionList[3])
  const short = (
    await success(['create', 'playhead', 'Lift', '--stdin'], {
      ...env,
      stdin: async () => JSON.stringify(actionList.slice(0, 3)),
    })
  ).value
  const longer = await success(['compose', 'playhead', '--stdin', '--with', 'ends.json'], {
    ...env,
    stdin: async () => JSON.stringify(short),
    read: async () => JSON.stringify(actionList.slice(3)),
  })
  assert.deepEqual(longer.value.controls, actionList)
  sample(
    key('create', 'control', 'command'),
    'missing seek destination',
    request(['create', 'control', 'seek', '--stdin']),
    false,
  )
  sample(
    key('create', 'control', 'command'),
    'unexpected pause destination',
    request(['create', 'control', 'pause', '-f', 't.json', '--expression', '-']),
    false,
  )
  const previewHost = { ...env, permissions: [...env.permissions, 'preview'] }
  const head = await success(['preview', 'source', '-f', liftClock, '--at', '750ms'], previewHost)
  const badState = structuredClone(head)
  badState.value.playhead.state.position = 0.5
  sample(key('preview', 'source', 'response'), 'fractional tick in a playhead', badState, false)
  const arrivalFile = examples + 'arrival.playhead.yaml'
  const marked = await success(['preview', 'source', '-f', arrivalFile, '--at', '1s'], previewHost)
  assert.equal(marked.value.playhead.state.recent[0].name, 'bell')
  const withMarkers = await success(['compile', 'playhead', '-f', arrivalFile, '--emit', 'feature'])
  assert.equal(withMarkers.value.options.markers.length, 2)
  for (const [reason, field, value] of [
    ['fractional marker tick', 'tick', 0.1],
    ['negative marker index', 'index', -1],
    ['zero marker position', 'position', 0],
  ]) {
    const bad = structuredClone(marked)
    bad.value.playhead.state.nextMarker[field] = value
    sample(key('preview', 'source', 'response'), reason, bad, false)
  }
  const overflow = structuredClone(marked)
  overflow.value.playhead.state.recent = Array(9).fill(marked.value.playhead.state.recent[0])
  sample(key('preview', 'source', 'response'), 'too many recent deliveries', overflow, false)
  {
    const extraction = await success(['export', 'marker', '0', '-f', arrivalFile, '--emit', 'effects'])
    const token = (value) => ({ ...env, stdin: async () => JSON.stringify(value) })
    const part = await success(['create', 'marker', '--at', '500ms', '--stdin'], token(extraction.value))
    const items = await success(['get', 'markers', '-f', arrivalFile])
    assert.deepEqual(part.value, items.value[0])
    const combined = await success(['compose', 'marker', '--stdin', '--with', 'open.yaml'], {
      ...token(part.value),
      read: async () => JSON.stringify(items.value[1].effects),
    })
    assert.equal(combined.value.effects.length, 2)
    const assembled = await success(
      ['compose', 'playhead', '-f', liftClock, '--markers', '-'],
      token(items.value),
    )
    assert.deepEqual(assembled.value.markers, items.value)
    const inspect = ['inspect', 'marker', '1', '-f', arrivalFile]
    const upcoming = await success([...inspect, '--tick', '1000000'])
    assert.equal(upcoming.value.due, 1250000)
    assert.equal((await success([...inspect, '--at', '500ms'])).value.due, null)
    sample(
      key('inspect', 'marker', 'command'),
      'two time scales',
      request([...inspect, '--tick', '0', '--at', '0']),
      false,
    )
    sample(
      key('compose', 'playhead', 'command'),
      'missing additions',
      request(['compose', 'playhead', '-f', liftClock]),
      false,
    )
    sample(
      key('inspect', 'marker', 'response'),
      'fractional marker deadline',
      { ...upcoming, value: { ...upcoming.value, due: 125.5 } },
      false,
    )
  }
  const gaitTree = examples + 'gait.blendTree.yaml'
  for (const verb of ['validate', 'compile', 'inspect'])
    await success([verb, 'blend-tree', '-f', gaitTree])
  const slice = await success(['preview', 'source', '-f', gaitTree, '--at', '500ms'], previewHost)
  const badColumn = structuredClone(slice)
  badColumn.value.blendTree.preview.channels[0].values[0] = '0m'
  sample(key('preview', 'source', 'response'), 'typed value in a numeric column', badColumn, false)
  const atStop = async (index, mode = 'stop') =>
    (await success(['export', 'blend-stop', String(index), '-f', gaitTree, '--emit', mode])).value
  const stopClip = await atStop(1, 'clip')
  const stopAxis = await atStop(1, 'measure')
  const middle = await success(['create', 'blend-stop', '--stdin', '--measure', 'axis.json'], {
    ...env,
    stdin: async () => JSON.stringify(stopClip),
    read: async () => JSON.stringify(stopAxis),
  })
  const idle = await atStop(0)
  const run = await atStop(2)
  const stroll = await success(['create', 'blend-tree', '--unit', 'm/s', '--stdin'], {
    ...env,
    stdin: async () => JSON.stringify([idle, middle.value]),
  })
  const rebuiltTree = await success(['compose', 'blend-tree', '--stdin', '--with', 'more.json'], {
    ...env,
    stdin: async () => JSON.stringify(stroll.value),
    read: async () => JSON.stringify(run),
  })
  assert.equal(rebuiltTree.value.stops.length, 3)
  sample(
    key('export', 'blend-stop', 'command'),
    'fractional index',
    request(['export', 'blend-stop', '0.5', '-f', gaitTree]),
    false,
  )
  const samplePose = ['query', 'blend-tree', '-f', gaitTree, '--at', '500ms']
  const mid = await success([...samplePose, '--driver', '5'])
  assert.equal(mid.value.heel.value, 0.25)
  await success([...samplePose, '--channel', 'angle', '--measure', '-'], {
    ...env,
    stdin: async () => JSON.stringify({ kind: 'quantity', unit: 'm/s', value: 3 }),
  })
  sample(
    key('query', 'blend-tree', 'command'),
    'two simultaneous axis inputs',
    request([...samplePose, '--measure', '-', '--driver', '3']),
    false,
  )
  {
    const world = ['--world', '03-krossa', '--project', 'examples/studio']
    const pathFrame = await success(['inspect', 'camera', ...world, '--frame', '480'])
    const free = await success(['query', 'camera', ...world, '--bookmark', 'braids'])
    const bookmark = await success(['inspect', 'bookmark', 'braids', ...world])
    assert.deepEqual(free.value, bookmark.value.pose)
    await success(['get', 'camera', ...world])
    await success(['get', 'bookmarks', ...world])
    await success(['export', 'bookmark', 'braids', ...world])
    const noLens = structuredClone(pathFrame)
    delete noLens.value.pose.fov
    sample(key('inspect', 'camera', 'response'), 'missing field of view', noLens, false)
    const mixed = request(['query', 'camera', ...world, '--bookmark', 'braids'])
    mixed.arguments.at = '20s'
    sample(key('query', 'camera', 'command'), 'bookmark and explicit time', mixed, false)
    const pass = JSON.parse(await env.read(examples + 'starter.world.json'))
    const saved = { ...pass.camera[0], id: 'look', label: 'Lookout', frame: 120 }
    delete saved.at
    const host = { ...env, stdin: async () => JSON.stringify({ ...pass, bookmarks: [saved] }) }
    const made = await success(
      ['create', 'bookmark', 'deck', '--stdin', '--label', '갑판', '--frame', '48'],
      host,
    )
    const linked = await success(
      ['compose', 'bookmark', '-f', examples + 'starter.world.json', '--with', '-'],
      {
        ...env,
        stdin: async () => JSON.stringify(made.value),
      },
    )
    assert.deepEqual(linked.value.bookmarks, [made.value])
    const collision = request(['create', 'bookmark', 'deck', '--stdin', '--bookmark', 'look'])
    collision.arguments.pose = 'pose.yaml'
    sample(key('create', 'bookmark', 'command'), 'two pose sources', collision, false)
    const badFrame = structuredClone(made)
    badFrame.value.frame = 1.5
    sample(key('create', 'bookmark', 'response'), 'fractional bookmark index', badFrame, false)
    const keyed = await success(['compose', 'camera', '--stdin', '--bookmark', 'look'], host)
    assert.equal(keyed.value.camera[1].at, 5)
    const apply = ['compose', 'camera', '-f', examples + 'starter.world.json']
    const restored = await success([...apply, '--with', '-'], {
      ...env,
      stdin: async () => JSON.stringify(keyed.value.camera),
    })
    assert.deepEqual(restored.value.camera, keyed.value.camera)
    const missingTime = request([...apply, '--pose', '-'])
    sample(key('compose', 'camera', 'command'), 'no time for a pose', missingTime, false)
    const mixedTrack = request([...apply, '--with', '-'])
    mixedTrack.arguments.frame = 120
    sample(key('compose', 'camera', 'command'), 'a selected frame and a full path', mixedTrack, false)
    const choice = ['camera', '-f', examples + 'starter.world.json', '--pose', '-', '--at', '2s']
    const editing = { ...previewHost, stdin: async () => JSON.stringify(free.value) }
    const proposal = await success(['plan', ...choice, '--pass-through'], editing)
    const estimate = await success(['diff', ...choice], editing)
    const changed = await success(['apply', 'camera-edit', '--stdin', '--dry-run'], {
      ...previewHost,
      stdin: async () => JSON.stringify(proposal.value),
    })
    assert.deepEqual(changed.value, estimate.value)
    const invalidUndo = structuredClone(changed)
    delete invalidUndo.value.undo.expectedRevision
    sample(key('apply', 'camera-edit', 'response'), 'unversioned camera undo', invalidUndo, false)
    const unpinned = structuredClone(proposal)
    delete unpinned.value.expectedRevision
    sample(key('plan', 'camera', 'response'), 'unversioned camera proposal', unpinned, false)
    const live = await success(['run', 'world', '--stdin', '--bookmark', 'look'], host)
    const sampled = await success(['simulate', 'world', '--stdin', '--bookmark', 'look'], host)
    assert.deepEqual(live.value.frame.pose, sampled.value.frame.pose)
    assert.equal(live.value.frame.t, 5)
    for (const kind of ['world', 'project']) {
      const copy = request(['run', kind, '--stdin', '--frame', '0'])
      copy.arguments.bookmark = 'look'
      sample(key('run', kind, 'command'), 'frame and bookmark', copy, false)
      const compare = request(['test', kind, '--stdin', '--frame', '0'])
      compare.arguments.against = 'intent.yaml'
      sample(key('test', kind, 'command'), 'frame and intent', compare, false)
    }
  }
  const stride = examples + 'stride.clip.yaml'
  for (const verb of ['validate', 'compile', 'inspect']) await success([verb, 'clip', '-f', stride])
  const pose = await success(['query', 'clip', '-f', stride, '--at', '750ms'])
  const angle = await success(['query', 'clip', '-f', stride, '--at', '750ms', '--channel', 'pitch'])
  assert.deepEqual(pose.value.pitch, angle.value)
  {
    const walker = examples + 'walker.skeleton.yaml'
    const body = ['skeleton', '-f', walker]
    const resting = await success(['preview', 'source', '-f', walker], previewHost)
    const misplaced = structuredClone(resting)
    misplaced.value.posture.sources[0].start.line = 0
    sample(key('preview', 'source', 'response'), 'joint before the first line', misplaced, false)
    const host = { ...env, stdin: async () => JSON.stringify(pose.value) }
    const info = await success(['validate', ...body])
    const operand = (data) => ({ ...env, stdin: async () => JSON.stringify(data) })
    const linkedRig = await success(['create', 'rig', '-f', walker, '--motion', stride])
    const reading = operand(linkedRig.value)
    const rig = ['rig', '--stdin']
    const newMotion = await success(['compose', ...rig, '--motion', stride], reading)
    assert.deepEqual(newMotion.value, linkedRig.value)
    await success(['validate', ...rig], reading)
    for (const emit of ['rig', 'skeleton', 'motion', 'bindings', 'rest'])
      await success(['compile', ...rig, '--emit', emit], reading)
    const frame = await success(['inspect', ...rig, '--at', '750ms'], reading)
    const picked = await success(['query', ...rig, '--joint', 'Toe', '--at', '750ms'], reading)
    assert.deepEqual(picked.value.position, frame.value.pose.joints.Toe.position)
    const trail = await success(['trace', ...rig, '--joint', 'Toe', '--timeline', 'times.yaml'], {
      ...reading,
      read: async () => '- at: 750ms\n- at: 0\n',
    })
    assert.deepEqual(trail.value.frames[0].position, picked.value.position)
    const incomplete = structuredClone(trail)
    incomplete.value.frames[0].position.pop()
    sample(key('trace', 'rig', 'response'), 'two coordinates', incomplete, false)
    {
      const leg = await success([
        'create',
        'two-bone',
        '--root',
        'Hip',
        '--hinge',
        'Knee',
        '--tip',
        'Ankle',
        '--pole',
        'z',
      ])
      const bare = await success(['create', 'reach', '--stdin', '--target', 'Guide'], operand(leg.value))
      const link = ['compose', 'constraint', '--stdin']
      const onGround = [...link, '--surface', examples + 'ramp.surface.json', '--drive', 'lift']
      const project = await success(onGround, operand(bare.value))
      const foot = await success([...link, '--align-to-normal', 'y'], operand(project.value))
      const combined = await success([...onGround, '--align-to-normal', 'y'], operand(bare.value))
      assert.deepEqual(foot.value, combined.value)
      await success([...onGround, '--vector', '[0,1,0]'], operand(bare.value))
      const step = await success(
        ['compose', 'rig', '-f', examples + 'free-step.rig.yaml', '--with', '-'],
        operand(foot.value),
      )
      for (const what of ['surface', 'clearance', 'reach']) {
        const fragment = await success(
          ['export', 'constraint', '0', '--stdin', '--emit', what],
          operand(step.value),
        )
        assert.deepEqual(fragment.value, what === 'reach' ? bare.value : foot.value.projection[what])
      }
      const trace = await success(
        ['inspect', 'rig', '--stdin', '--at', '500ms', '--trace'],
        operand(step.value),
      )
      assert.deepEqual(trace.value.contacts[0].position, [2, 0.5, 1])
      const record = await success(['trace', 'constraint', '0', '--stdin', '--timeline', 'leg.yaml'], {
        ...operand(step.value),
        read: async () => '- at: 500ms\n- at: 0\n- at: 500ms\n',
      })
      assert.deepEqual(record.value.frames[0].contact, trace.value.contacts[0])
      assert.deepEqual(record.value.frames[0].tip, trace.value.pose.joints.Ankle)
      const badTip = structuredClone(record)
      badTip.value.frames[1].tip.position.pop()
      sample(key('trace', 'constraint', 'response'), 'missing tip coordinate', badTip, false)
      const badContact = structuredClone(record)
      badContact.value.frames[1].contact.clearance = -1
      sample(key('trace', 'constraint', 'response'), 'negative clearance', badContact, false)
      const noTerrain = structuredClone(foot)
      delete noTerrain.value.projection
      sample(key('compose', 'constraint', 'response'), 'missing projection', noTerrain, false)
      const wrong = request(onGround)
      wrong.arguments.clearance = 'lift.json'
      sample(key('compose', 'constraint', 'command'), 'two clearance values', wrong, false)
      const both = request([...link, '--align-to-normal', 'y'])
      both.arguments.vector = [0, 1, 0]
      sample(key('compose', 'constraint', 'command'), 'two axes', both, false)
    }
    const arm = ['rig', '-f', examples + 'grab.rig.yaml']
    const armFile = arm[2]
    const chain = await success([
      'create',
      'two-bone',
      '--root',
      'Shoulder',
      '--hinge',
      'Elbow',
      '--tip',
      'Wrist',
      '--pole',
      'y',
    ])
    const armChain = await success(['export', 'constraint', '0', '-f', armFile, '--emit', 'chain'])
    assert.deepEqual(chain.value, armChain.value)
    const aim = await success(
      ['create', 'constraint', '--target', 'Handle', '--outside', 'clamp', '--stdin'],
      operand(chain.value),
    )
    const projected = structuredClone((await success(['compile', ...arm])).value)
    const deck = JSON.parse(await env.read(examples + 'ridge.air.json'))
    deck.lattice.space.id = 'Deck'
    deck.unit = 'm'
    projected.constraints[0].projection = {
      kind: 'projectOn',
      surface: {
        kind: 'surface',
        version: 1,
        field: deck,
        radius: { kind: 'quantity', unit: 'm', value: 0.1 },
      },
      clearance: { kind: 'quantity', unit: 'm', value: 0.15 },
    }
    const contact = await success(
      ['inspect', 'rig', '--trace', '--at', '250ms', '--stdin'],
      operand(projected),
    )
    const noUp = structuredClone(contact)
    noUp.value.contacts[0].normal.pop()
    sample(key('inspect', 'rig', 'response'), 'incomplete surface normal', noUp, false)
    const buried = structuredClone(contact)
    buried.value.contacts[0].clearance = -0.1
    sample(key('inspect', 'rig', 'response'), 'negative clearance', buried, false)
    const declared = await success(['get', 'constraints', '-f', armFile])
    assert.deepEqual(declared.value, [aim.value])
    const both = request(['compose', 'rig', '-f', armFile, '--with', 'more.json'])
    both.arguments.motion = stride
    sample(key('compose', 'rig', 'command'), 'two operations on a rig', both, false)
    const bent = structuredClone(chain)
    bent.value.pole = [0, 1]
    sample(key('create', 'two-bone', 'response'), 'missing third axis component', bent, false)
    const goal = await success(['preview', 'source', '-f', armFile, '--at', '750ms'], previewHost)
    const invalidTarget = structuredClone(goal)
    delete invalidTarget.value.posture.constraints[0].source
    sample(key('preview', 'source', 'response'), 'reach with no source span', invalidTarget, false)
    const grip = await success(['inspect', ...arm, '--at', '750ms', '--trace'])
    await success(['compile', ...arm, '--emit', 'constraints'])
    const order = await success(['compile', ...arm, '--emit', 'steps'])
    assert.deepEqual(order.value, grip.value.constraints.steps)
    const negative = structuredClone(grip)
    negative.value.constraints.results[0].residual = -1
    sample(key('inspect', 'rig', 'response'), 'negative residual', negative, false)
    const invalidOrder = structuredClone(order)
    invalidOrder.value[0].after = [1.5]
    sample(key('compile', 'rig', 'response'), 'fractional solver index', invalidOrder, false)
    const broken = structuredClone(frame)
    broken.value.rig.bindings[0].channels = []
    sample(key('inspect', 'rig', 'response'), 'unbound motion channel', broken, false)
    const duplicate = request(['query', ...rig, '--driver', '0'])
    duplicate.arguments.measure = 'speed.json'
    sample(key('query', 'rig', 'command'), 'two driver inputs', duplicate, false)
    const neither = request(['compose', ...rig, '--motion', stride])
    delete neither.arguments.motion
    sample(key('compose', 'rig', 'command'), 'no replacement', neither, false)
    const step = ['create', 'joint-step']
    await success([...step, 'offset', '--unit', 'm', '--xyz', '[0,0,0]'])
    await success([...step, 'slide', '--axis', 'x', '--unit', 'cm', '--value', '0'])
    await success(
      [...step, 'turn', '--vector', '[0,1,0]', '--measure', '-'],
      operand({ kind: 'quantity', unit: 'deg', value: 45 }),
    )
    const twist = [...step, 'turn', '--axis', 'x', '--unit', 'deg', '--drive', 'pitch']
    await success(twist)
    const wrongUnit = request(twist)
    wrongUnit.arguments.unit = 'm'
    sample(key('create', 'joint-step', 'command'), 'length used as angle', wrongUnit, false)
    const wrongAxis = request(twist)
    wrongAxis.arguments.vector = [1, 0, 0]
    sample(key('create', 'joint-step', 'command'), 'ambiguous axis', wrongAxis, false)
    const rows = await success(['get', 'joints', '-f', walker])
    const toeSteps = await success(['export', 'joint', 'Toe', '-f', walker, '--emit', 'steps'])
    const joint = await success(
      ['create', 'joint', 'Toe', '--parent', 'Ankle', '--stdin'],
      operand(toeSteps.value),
    )
    const blank = await success(['create', 'joint', 'Toe', '--parent', 'Ankle'])
    const rebuilt = await success(['compose', 'joint', '--stdin', '--with', 'offset.json'], {
      ...operand(blank.value),
      read: async () => JSON.stringify(toeSteps.value),
    })
    assert.deepEqual(rebuilt.value, joint.value)
    const partial = await success(
      ['create', 'skeleton', 'Walker', '--unit', 'm', '--stdin'],
      operand(joint.value),
    )
    const linked = await success(['compose', 'skeleton', '--stdin', '--with', 'parent.json'], {
      ...operand(partial.value),
      read: async () => JSON.stringify(rows.value[1]),
    })
    assert.deepEqual(linked.value.joints, rows.value)
    const invalidParent = structuredClone(joint)
    invalidParent.value.parent = 12
    sample(key('create', 'joint', 'response'), 'numeric parent name', invalidParent, false)
    const invalidLength = request(['create', 'skeleton', 'Walker', '--unit', 'm', '--stdin'])
    invalidLength.arguments.unit = 'deg'
    sample(key('create', 'skeleton', 'command'), 'angular joint positions', invalidLength, false)
    assert.deepEqual(info.value.order, ['Ankle', 'Toe'])
    for (const emit of ['skeleton', 'inputs', 'rest'])
      await success(['compile', ...body, '--emit', emit])
    await success(['inspect', ...body])
    const posed = await success(['inspect', ...body, '--pose', '-'], host)
    const full = await success(['query', ...body, '--pose', '-'], host)
    assert.deepEqual(posed.value.pose, full.value)
    const toe = await success(['query', ...body, '--pose', '-', '--joint', 'Toe'], host)
    assert.deepEqual(toe.value.rotation, full.value.joints.Toe.rotation)
    const invalid = structuredClone(toe)
    invalid.value.rotation.pop()
    sample(key('query', 'skeleton', 'response'), 'three-element quaternion', invalid, false)
    const badFrame = structuredClone(full)
    badFrame.value.space.unit = 'deg'
    sample(key('query', 'skeleton', 'response'), 'angular length unit', badFrame, false)
    const missing = structuredClone(posed)
    delete missing.value.pose
    sample(key('inspect', 'skeleton', 'response'), 'missing rest and sampled pose', missing, false)
  }
  const damagedPose = structuredClone(pose)
  damagedPose.value.pitch.value = '30deg'
  sample(key('query', 'clip', 'response'), 'unnormalized angle', damagedPose, false)
  await success(['preview', 'source', '-f', stride, '--at', '250ms'], {
    ...env,
    permissions: [...env.permissions, 'preview'],
  })
  const clearance = await success(['export', 'channel', 'clearance', '-f', stride])
  const ankle = await success(['export', 'channel', 'pitch', '--emit', 'track', '-f', stride])
  const channel = await success(['create', 'channel', 'pitch', '--stdin'], {
    ...env,
    stdin: async () => JSON.stringify(ankle.value),
  })
  const firstClip = await success(['create', 'clip', '--stdin'], {
    ...env,
    stdin: async () => JSON.stringify([clearance.value]),
  })
  const rebuilt = await success(['compose', 'clip', '-f', 'step.json', '--with', '-'], {
    ...env,
    read: async () => JSON.stringify(firstClip.value),
    stdin: async () => JSON.stringify(channel.value),
  })
  const channels = await success(['get', 'channel', '--stdin'], {
    ...env,
    stdin: async () => JSON.stringify(rebuilt.value),
  })
  assert.deepEqual(
    channels.value.map((c) => c.id),
    ['clearance', 'pitch'],
  )
  sample(
    key('compose', 'clip', 'command'),
    'missing append input',
    request(['compose', 'clip', '-f', stride]),
    false,
  )
  const lift = examples + 'lift.track.yaml'
  {
    const pipe = (data) => ({ ...env, stdin: async () => JSON.stringify(data.value) })
    const time = await success(['compile', 'playhead', '-f', arrivalFile, '--emit', 'time'])
    const height = await success(['connect', 'track', '-f', lift, '--signal', '-'], pipe(time))
    const pitch = await success(
      ['connect', 'clip', '-f', stride, '--channel', 'pitch', '--signal', '-'],
      pipe(time),
    )
    const connect = [
      'connect',
      'ui',
      'needle',
      '-f',
      examples + 'lift.ui.yaml',
      '--game',
      arrivalFile,
      '--rotation',
      '-',
    ]
    const screen = await success([...connect, '--motion', 'essential'], pipe(pitch))
    const linked = await success(['validate', 'ui', '--stdin', '--game', arrivalFile], pipe(screen))
    assert.equal(linked.value.linked, true)
    const sky = JSON.parse(await env.read(examples + 'starter.world.json'))
    const wiring = await success(['compile', 'playhead', '-f', arrivalFile, '--emit', 'game'])
    const frame = await success(['inspect', 'ui', '--stdin', '--world', 'lift.json', '--at', '1s'], {
      ...pipe(screen),
      read: async () => JSON.stringify({ ...sky, simulation: { game: wiring.value, bindings: [] } }),
    })
    const needle = frame.value.items.find((item) => item.id === 'needle')
    assert.equal(needle.radians, Math.PI / 6)
    const badAngle = structuredClone(frame)
    badAngle.value.items.find((item) => item.id === 'needle').radians = '30deg'
    sample(key('inspect', 'ui', 'response'), 'non-numeric layout angle', badAngle, false)
    const badMotion = request(connect)
    badMotion.arguments.motion = 'any'
    sample(key('connect', 'ui', 'command'), 'unknown motion policy', badMotion, false)
    const input = ['signal', '-f', arrivalFile, '--signal', '-']
    const info = await success(['describe', ...input], pipe(height))
    const range = await success(['describe', ...input, '--emit', 'range'], pipe(height))
    assert.deepEqual(info.value.output, range.value)
    const query = ['query', ...input, '--tick', '1000000']
    const reading = await success(query, pipe(height))
    const measure = await success([...query, '--emit', 'quantity'], pipe(height))
    const scalar = await success([...query, '--emit', 'value'], pipe(height))
    assert.equal(reading.value.value, 2)
    assert.equal(measure.value.value, scalar.value)
    const bad = structuredClone(reading)
    bad.value.origin.unit[1] = -1
    sample(key('query', 'signals', 'response'), 'negative signal path', bad, false)
    sample(
      key('query', 'signals', 'command'),
      'simultaneous time and tick',
      request([...query, '--at', '1s']),
      false,
    )
    const incomplete = request(['describe', ...input])
    delete incomplete.arguments.signal
    sample(key('describe', 'signals', 'command'), 'missing signal pipeline', incomplete, false)
  }
  for (const verb of ['validate', 'compile', 'connect', 'inspect', 'query']) {
    const output = await success([
      verb,
      'track',
      '-f',
      lift,
      ...(verb === 'query' ? ['--at', '250ms'] : []),
    ])
    if (verb === 'query') assert.deepEqual(output.value, { kind: 'quantity', unit: 'm', value: 0.625 })
  }
  const stage = await success(['create', 'game', '-f', examples + 'stage.entity.yaml'])
  const seconds = await success(['export', 'port', 'Stage.elapsed', '--emit', 'signal', '--stdin'], {
    ...env,
    stdin: async () => JSON.stringify(stage.value),
  })
  const playheadEnv = { ...env, stdin: async () => JSON.stringify(seconds.value) }
  const connect = ['connect', 'clip', '-f', stride, '--signal', '-']
  const pair = await success(connect, playheadEnv)
  const single = await success([...connect, '--channel', 'pitch'], playheadEnv)
  assert.deepEqual(pair.value.pitch, single.value)
  const endpoints = ['--targets', examples + 'ankle.inlets.yaml', '--sample']
  const sampled = await success([...connect, ...endpoints], playheadEnv)
  assert.deepEqual(
    sampled.value.map((row) => row.target.ref.component),
    ['height', 'pitch'],
  )
  sample(
    key('connect', 'clip', 'command'),
    'sample without targets',
    request([...connect, '--sample']),
    false,
  )
  sample(
    key('connect', 'clip', 'command'),
    'channel with targets',
    request([...connect, ...endpoints, '--channel', 'pitch']),
    false,
  )
  const driver = await success(['connect', 'track', '-f', lift, '--signal', '-'], {
    ...env,
    stdin: async () => JSON.stringify(seconds.value),
  })
  assert.equal(driver.value.steps[0].kind, 'animate')
  sample(
    key('connect', 'track', 'command'),
    'ambiguous playhead',
    request(['connect', 'track', '-f', lift, '--signal', 'clock.json', '--expression', 'expr.json']),
    false,
  )
  const upper = await success(['export', 'keyframe', '1', '-f', lift])
  const lower = await success(['create', 'keyframe', '--stdin', '--at', '0', '--ease', 'smoothStep'], {
    ...env,
    stdin: async () => JSON.stringify({ kind: 'quantity', unit: 'm', value: 0 }),
  })
  const made = await success(['create', 'track', '--unit', 'm', '--stdin'], {
    ...env,
    stdin: async () => JSON.stringify([lower.value, upper.value]),
  })
  assert.equal(made.value.mode, 'once')
  await success(['compose', 'track', '--mode', 'loop', '-f', lift])
  sample(
    key('compose', 'track', 'command'),
    'missing key and mode',
    request(['compose', 'track', '-f', lift]),
    false,
  )
  const scene = await success(['preview', 'source', '-f', lift, '--at', '1.75s'], {
    ...env,
    permissions: [...env.permissions, 'preview'],
  })
  const damaged = structuredClone(scene)
  damaged.value.track.preview.easing[0] = 'smoothStep'
  sample(key('preview', 'source', 'response'), 'non-numeric preview column', damaged, false)
  const ledge = await success(
    ['create', 'floor', '--stdin', '--accepts', 'limits.json', '--impact', 'land'],
    {
      ...env,
      stdin: async () => JSON.stringify({ kind: 'quantity', unit: 'm', value: 98 }),
      read: async () => JSON.stringify({ unit: 'm', min: 0, max: 120 }),
    },
  )
  const landing = await success([
    'compose',
    'motion',
    '-f',
    examples + 'stone.motion.yaml',
    '--floor',
    examples + 'ledge.floor.yaml',
  ])
  assert.deepEqual(landing.value.floor, ledge.value)
  for (const emit of ['floor', 'grounded', 'feature']) {
    await success(['compile', 'motion', '--stdin', '--emit', emit], {
      ...env,
      stdin: async () => JSON.stringify(landing.value),
    })
  }
  const gait = await gaitInputs(
    examples,
    async (argv, data) =>
      (await success(argv, { ...env, stdin: async () => JSON.stringify(data) })).value,
  )
  const gaitEnv = { ...env, read: async (file) => gait.get(file) ?? env.read(file) }
  const drive = [
    'connect',
    'blend-tree',
    '-f',
    gaitTree,
    '--signal',
    'gait.time.json',
    '--driver',
    'gait.speed.json',
  ]
  const rig = await success([...drive, '--targets', examples + 'gait.inlets.yaml', '--sample'], gaitEnv)
  const treeDrive = await success(drive, gaitEnv)
  const heel = await success([...drive, '--channel', 'heel'], gaitEnv)
  assert.deepEqual(heel.value, treeDrive.value.heel)
  assert.deepEqual(rig.value[0].signal.steps[0], heel.value.steps[0])
  const badAxis = structuredClone(rig)
  badAxis.value[0].signal.steps[0].driver.steps[0].to = 'Bogus'
  sample(key('connect', 'blend-tree', 'response'), 'invalid nested driver unit', badAxis, false)
  const mixed = await success(
    [
      'compose',
      'port',
      '-f',
      'gait.walk.json',
      '--with',
      'gait.sprint.json',
      '--weight',
      'gait.weight.json',
    ],
    gaitEnv,
  )
  assert.equal(mixed.value.steps[1].kind, 'blend')
  const wrongWeight = structuredClone(mixed)
  wrongWeight.value.steps[1].weight.steps[1].limits.max = '6'
  sample(key('compose', 'port', 'response'), 'non-numeric clamp in a blend', wrongWeight, false)
  const positions = await ridgeInputs(examples, success)
  const lookup = await success(
    [
      'connect',
      'field',
      '-f',
      examples + 'ridge.air.json',
      '--x',
      'ridge.x.json',
      '--z',
      'ridge.z.json',
    ],
    {
      ...env,
      read: async (file) => positions.get(file) ?? env.read(file),
    },
  )
  {
    const file = examples + 'deck.controller.yaml'
    const cross = examples + 'cross.move.yaml'
    const args = ['controller', '-f', file]
    await success(['validate', ...args])
    const original = await success(['validate', ...args, '--pass-through'])
    const ir = await success(['compile', ...args])
    assert.deepEqual(ir.value, original.value)
    const fixtures = deckInputs(file, ir.value, parseYaml(await env.read(cross)))
    const resolved = await success(['resolve', 'obstacle', 'screen', '-f', file])
    assert.deepEqual(resolved.value.source, ['parts', 0, 'parts', 3, 'obstacle'])
    for (const [, argv, expected] of fixtures.examples) {
      const actual = await success(argv, {
        ...env,
        read: async (name) => fixtures.files.get(name) ?? env.read(name),
      })
      assert.deepEqual(actual.value, expected)
    }
    const forbidden = request([
      'create',
      'controller',
      'Visitor',
      '--space',
      'Deck',
      '--unit',
      'm',
      '--radius',
      'r.json',
      '--response',
      'stop',
      '--limit',
      '2',
    ])
    sample(key('create', 'controller', 'command'), 'slide count with stop policy', forbidden, false)
    const view = await success(['inspect', ...args, '--input', cross])
    const motion = await success(['query', ...args, '--input', cross])
    assert.deepEqual(view.value.movement, motion.value)
    const follow = ['simulate', ...args, '--input', examples + 'deck.path.yaml']
    const route = await success(follow)
    assert.deepEqual(route.value.steps[0].movement, motion.value)
    for (const emit of ['position', 'distance'])
      assert.deepEqual((await success([...follow, '--emit', emit])).value, route.value[emit])
    const brokenPath = structuredClone(route)
    brokenPath.value.steps[1].movement.distance = -1
    sample(key('simulate', 'controller', 'response'), 'negative leg length', brokenPath, false)
    const first = await success(['query', 'controller', 'cast', '-f', file, '--input', cross])
    assert.deepEqual(first.value, motion.value.legs[0].hit)
    for (const key of ['position', 'distance', 'state', 'legs']) {
      const selected = await success(['query', ...args, '--input', cross, '--emit', key])
      assert.deepEqual(selected.value, motion.value[key])
    }
    for (const key of ['obstacles', 'steps', 'radius', 'response'])
      assert.deepEqual(
        (await success(['compile', ...args, '--emit', key])).value,
        view.value.controller[key],
      )
    const located = await success(['explain', ...args, '--input', cross])
    assert.deepEqual(
      located.value.movement.legs[0].hit.contacts[0].source,
      located.value.obstacles[1].source,
    )
    const host = {
      ...env,
      read: async (file) =>
        file === 'end.json' ? JSON.stringify(motion.value.position) : env.read(file),
    }
    assert.equal(
      (await success(['query', 'controller', 'open', '-f', file, '--input', 'end.json'], host)).value,
      true,
    )
    const impossible = structuredClone(first)
    impossible.value.fraction = 1.5
    sample(key('query', 'controller', 'response'), 'late contact after the segment', impossible, false)
    const badMotion = structuredClone(motion)
    badMotion.value.legs[0].hit.contacts[0].normal = [1, 0, 0]
    sample(key('query', 'controller', 'response'), '3D normal in plane', badMotion, false)
    sample(
      key('query', 'controller', 'command'),
      'open has no path to project',
      request(['query', 'controller', 'open', '-f', file, '--input', cross, '--emit', 'legs']),
      false,
    )
  }
  {
    const args = ['audio-graph', '-f', examples + 'valley.audioGraph.yaml']
    const create = ['create', 'audio-bus', 'air', '--asset', 'wind', '--loop']
    const extra = await success(create)
    const output = await success([
      'create',
      'audio-speaker',
      'main',
      '--inputs',
      '["air"]',
      '--gain',
      '0.75',
      '--attack',
      '10ms',
      '--release',
      '2s',
    ])
    const virtual = new Map([
      ['air.json', JSON.stringify(extra.value)],
      ['main.json', JSON.stringify(output.value)],
      [
        'level.json',
        JSON.stringify({ kind: 'pan', value: { kind: 'quantity', unit: 'ratio', value: 0 } }),
      ],
    ])
    const host = { ...env, read: async (file) => virtual.get(file) ?? env.read(file) }
    await success(
      ['create', 'audio-graph', 'Cloud', '--with', 'air.json', '--speaker', 'main.json'],
      host,
    )
    await success(['compose', 'audio-bus', '-f', 'air.json', '--with', 'level.json'], host)
    await success(['compose', ...args, '--replace', 'main.json'], host)
    const hz = [
      'create',
      'audio-control',
      'cutoff',
      '--unit',
      'Hz',
      '--min',
      '100',
      '--max',
      '9500',
      '--tau',
      '250ms',
    ]
    const cutoff = await success(hz)
    virtual.set('cutoff.yaml', JSON.stringify(cutoff.value))
    const filter = [
      'create',
      'audio-stage',
      '--mode',
      'lowpass',
      '--with',
      'cutoff.yaml',
      '--resonance-db',
      '-3',
    ]
    await success(filter, host)
    await success(['create', 'audio-stage', '--mode', 'gain', '--value', '0'])
    const badFilter = request(filter)
    badFilter.arguments.mode = 'pan'
    sample(key('create', 'audio-stage', 'command'), 'pan with resonance', badFilter, false)
    const missingBound = request(hz)
    delete missingBound.arguments.max
    sample(
      key('create', 'audio-control', 'command'),
      'frequency with no upper bound',
      missingBound,
      false,
    )
    const conflicting = request(create)
    conflicting.arguments.inputs = ['river']
    sample(key('create', 'audio-bus', 'command'), 'two simultaneous bus sources', conflicting, false)
    const loud = structuredClone(output)
    loud.value.gain = 1.1
    sample(key('create', 'audio-speaker', 'response'), 'speaker gain above unity', loud, false)
    const graphFile = args.slice(1)
    for (const [kind, name] of [
      ['audio-bus', 'river'],
      ['audio-speaker', 'main'],
      ['audio-control', 'cutoff'],
    ]) {
      const members = await success(['get', kind, ...graphFile])
      const member = await success(['export', kind, name, ...graphFile])
      assert.deepEqual(
        members.value.find((v) => v.id === name),
        member.value,
      )
      await success(['resolve', kind, name, ...graphFile])
    }
    const stages = await success(['export', 'audio-bus', 'river', ...graphFile, '--emit', 'stages'])
    const uses = await success(['explain', 'audio-control', 'cutoff', ...graphFile])
    assert.deepEqual(uses.value.uses[0].control, stages.value[0].value)
    const invalidUse = structuredClone(uses)
    invalidUse.value.uses = []
    sample(
      key('explain', 'audio-control', 'response'),
      'a live slot without a binding',
      invalidUse,
      false,
    )
    const controls = ['--input', examples + 'valley.levels.yaml']
    await success(['validate', ...args])
    const ir = await success(['validate', ...args, '--pass-through'])
    // Export each plan-specific input schema, then check it with the Go validator.
    // The reference verdict comes from the compiled engine, independently of Zod.
    const front = bus(
      'front',
      looping('wind'),
      gain(control('constructor', normalized())),
      gain(control('toString', normalized())),
    )
    const shared = audioGraph('Shared', front, speaker('out', mix('front')))
    const steady = audioGraph('Steady', extra.value, output.value)
    for (const graph of [ir.value, shared, steady]) {
      const plan = compileAudioGraph(graph)
      const name = 'controls_' + plan.ir.id
      virtual.set('graph.json', JSON.stringify(graph))
      const describe = ['describe', 'audio-graph', '-f', 'graph.json']
      const preview = await success(describe, host)
      const exported = await success([...describe, '--emit', 'schema'], host)
      assert.deepEqual(preview.value.inputSchema, exported.value)
      await saveSchema(name, exported.value)
      const compare = (label, levels) => sample(name, label, levels, plan.sample(levels).ok)
      const lows = Object.fromEntries(plan.controls.map((c) => [c.id, c.range.min]))
      const highs = Object.fromEntries([...plan.controls].reverse().map((c) => [c.id, c.range.max]))
      compare('lower bounds', lows)
      compare('reverse order, upper bounds', highs)
      compare('unexpected input', { ...lows, unexpected: 1 })
      compare('array', [])
      compare('null', null)
      for (const { id, range } of plan.controls) {
        const missing = { ...lows }
        delete missing[id]
        compare('missing ' + id, missing)
        for (const value of [range.min - 1, range.max + 1, String(range.min), null, false])
          compare('invalid ' + id + ' ' + JSON.stringify(value), { ...lows, [id]: value })
      }
    }
    assert.deepEqual((await success(['compile', ...args])).value, ir.value)
    const queried = await success(['query', ...args, ...controls])
    const view = await success(['inspect', ...args, ...controls])
    assert.deepEqual(view.value.values, queried.value)
    for (const field of ['buses', 'controls', 'assets', 'unused', 'output', 'steps'])
      assert.deepEqual(
        (await success(['compile', ...args, '--emit', field])).value,
        view.value.graph[field],
      )
    const locations = await success(['explain', ...args])
    const badSource = structuredClone(locations)
    badSource.value.controls[0].source.end.offset = -1
    sample(key('explain', 'audio-graph', 'response'), 'negative graph source span', badSource, false)
    const badSlot = structuredClone(view)
    badSlot.value.graph.buses[0].stages[0].value.slot = -1
    sample(key('inspect', 'audio-graph', 'response'), 'negative control slot', badSlot, false)
    const conflict = request(['inspect', ...args, ...controls])
    conflict.arguments.inspector = 'board.yaml'
    sample(
      key('inspect', 'audio-graph', 'command'),
      'simultaneous inspection and control input',
      conflict,
      false,
    )
  }
  {
    const args = ['soundtrack', '-f', examples + 'watch.soundtrack.json']
    const block = ['mix', ...args, '--sources', examples + 'watch.sources.yaml', '--start', '6']
    const mix = await success(block)
    const pcm = await success([...block, '--emit', 'pcm', '--pass-through'])
    const summary = await success([...block, '--emit', 'report'])
    assert.deepEqual(mix.value, { report: summary.value, pcm: pcm.value })
    await success(['get', 'schema', 'soundtrack-sources'])
    const fractional = request(block)
    fractional.arguments.start = 1.1
    sample(key('mix', 'soundtrack', 'command'), 'fractional sample address', fractional, false)
    const noSamples = structuredClone(pcm)
    noSamples.value.channels[0] = []
    sample(key('mix', 'soundtrack', 'response'), 'empty output channel', noSamples, false)
    const negativeClip = structuredClone(mix)
    negativeClip.value.report.clipped = -1
    sample(key('mix', 'soundtrack', 'response'), 'negative overload count', negativeClip, false)
    await success(['validate', ...args])
    const input = await success(['validate', ...args, '--pass-through'])
    for (const emit of ['music', 'outputs', 'transitions'])
      await success(['compile', ...args, '--emit', emit])
    const game = ['-f', examples + 'watch.game.json', '--replay', examples + 'watch.replay.json']
    const log = await success(['get', 'outputs', 'Watch', ...game, '--tick', '1500000'])
    assert.deepEqual(log.value, input.value.outputs)
    const badValue = structuredClone(log)
    badValue.value[0].value = '1'
    sample(key('get', 'output', 'response'), 'text instead of numeric payload', badValue, false)
    const conflict = request(['get', 'outputs', ...game, '--at', '2s'])
    conflict.arguments.tick = 2000000
    sample(key('get', 'output', 'command'), 'tick and elapsed time together', conflict, false)
    const cut = await success(['branch', ...args, '--at', '1s'])
    assert.deepEqual(cut.value.outputs, input.value.outputs.slice(0, 2))
    const port = examples + 'port.music.yaml'
    const swapped = await success(['compose', ...args, '--music', port])
    const fresh = await success(['create', 'soundtrack', '-f', port, '--with', 'alerts.json'], {
      ...env,
      read: async (file) =>
        file === 'alerts.json' ? JSON.stringify(input.value.outputs) : env.read(file),
    })
    assert.deepEqual(fresh.value, swapped.value)
    const missingCut = request(['branch', ...args, '--at', '1s'])
    delete missingCut.arguments.at
    sample(key('branch', 'soundtrack', 'command'), 'no branch point', missingCut, false)
    const noChanges = request(['compose', ...args, '--music', port])
    delete noChanges.arguments.music
    sample(key('compose', 'soundtrack', 'command'), 'no music edits', noChanges, false)
    const info = await success(['inspect', ...args, '--at', '1500ms'])
    const at = await success(['query', ...args, '--at', '1s500ms'])
    assert.deepEqual(info.value.frame, at.value)
    assert.equal(info.value.soundtrack.outputs, input.value.outputs.length)
    const negative = structuredClone(at)
    negative.value.gains[0] = -1
    sample(key('query', 'soundtrack', 'response'), 'negative gain', negative, false)
    const wrong = structuredClone(info)
    wrong.value.soundtrack.transitions[0].tick = 0.25
    sample(key('inspect', 'soundtrack', 'response'), 'non-integer transition tick', wrong, false)
    const conflicting = request(['inspect', ...args, '--at', '0s'])
    conflicting.arguments.inspector = 'count.json'
    sample(key('inspect', 'soundtrack', 'command'), 'coincident inspector and frame', conflicting, false)
  }
  {
    const args = ['music', '-f', examples + 'port.music.yaml']
    await success(['create', 'music-stem', 'harbor'])
    const route = await success([
      'create',
      'music-route',
      'alarm',
      '--target',
      'siren',
      '--duration',
      '1s',
    ])
    const nested = await success(['create', 'music', 'Wrapped', '--with', args[2]])
    assert.deepEqual(nested.value.parts[0].parts[2], route.value)
    for (const [kind, id] of [
      ['music-route', 'clear'],
      ['music-stem', 'battle'],
    ]) {
      const listed = await success(['get', kind, '-f', args[2]])
      const active = await success(['export', kind, id, '-f', args[2]])
      assert.deepEqual(listed.value[1], active.value)
      const span = await success(['resolve', kind, id, '-f', args[2]])
      const broken = structuredClone(span)
      broken.value.start.offset = -1
      sample(key('resolve', kind, 'response'), 'negative score offset', broken, false)
    }
    const remove = ['compose', ...args, '--remove', 'alarm', '--scope', 'route']
    await success(remove)
    const unscoped = request(remove)
    delete unscoped.arguments.scope
    sample(key('compose', 'music', 'command'), 'removal without a scope', unscoped, false)
    const mixed = request(remove)
    mixed.arguments.replace = 'change.json'
    sample(key('compose', 'music', 'command'), 'replace and remove together', mixed, false)
    await success(['validate', ...args])
    const ir = await success(['validate', ...args, '--pass-through'])
    assert.deepEqual((await success(['compile', ...args])).value, ir.value)
    const view = await success(['inspect', ...args])
    const origins = await success(['explain', ...args])
    for (const key of ['stems', 'routes', 'steps']) {
      assert.deepEqual((await success(['compile', ...args, '--emit', key])).value, view.value.music[key])
    }
    const wrongSlot = structuredClone(view)
    wrongSlot.value.music.routes[0].target = -1
    sample(key('inspect', 'music', 'response'), 'negative stem index', wrongSlot, false)
    const wrongEdit = structuredClone(origins)
    wrongEdit.value.steps.at(-1).scope = 'command'
    sample(key('explain', 'music', 'response'), 'unrecognized music edit scope', wrongEdit, false)
  }
  {
    const contact = contactInputs(examples + 'plate.domain.json')
    for (const kind of ['action', 'domain']) {
      const result = await success([
        'simulate',
        kind,
        'fire',
        '-f',
        examples + 'plate.domain.json',
        '--at',
        '300ms',
        '--emit',
        'outputs',
      ])
      assert.deepEqual(result.value, contact.examples[0][2].outputs)
    }
    const replay = [
      'replay',
      'domain',
      '-f',
      examples + 'beacon.domain.yaml',
      '--actions',
      examples + 'beacon.actions.yaml',
      '--emit',
      'outputs',
    ]
    const events = await success(replay)
    assert.equal(events.value[0].name, 'click')
    const tracing = request(replay)
    tracing.arguments.trace = true
    sample(key('replay', 'domain', 'command'), 'trace in an output-only projection', tracing, false)
    for (const [id, argv, expected] of contact.examples) {
      const out = await success(argv, {
        ...env,
        read: async (file) => contact.files.get(file) ?? env.read(file),
      })
      assertEffect(id, out.value, expected)
      const broken = structuredClone(out)
      if (argv[0] === 'simulate') {
        delete broken.value.outputs
        sample(key('simulate', 'action', 'response'), 'incomplete receipt', broken, false)
      } else {
        broken.value[0].input.seed = -1
        sample(key('query', 'burst', 'response'), 'negative contact seed', broken, false)
      }
    }
  }
  {
    const args = ['vfx-sequence', '-f', examples + 'ricochet.vfx-sequence.json']
    await success(['validate', ...args])
    const raw = await success(['validate', ...args, '--pass-through'])
    const recording = await success(['compile', ...args])
    assert.deepEqual(raw.value, recording.value)
    const brass = burstInputs(args[2], recording.value)
    for (const [, argv, expected] of brass.examples) {
      const result = await success(argv, {
        ...env,
        read: async (file) => brass.files.get(file) ?? env.read(file),
      })
      assert.deepEqual(result.value, expected)
    }
    const noCut = request(['branch', ...args, '--at', '250ms'])
    delete noCut.arguments.at
    sample(key('branch', 'vfx-sequence', 'command'), 'branch needs a cut time', noCut, false)
    const noEdit = request(['compose', ...args, '--effect', 'brass.json'])
    delete noEdit.arguments.effect
    sample(key('compose', 'vfx-sequence', 'command'), 'empty composition', noEdit, false)
    const invalidBurst = structuredClone(recording)
    invalidBurst.value.bursts[0].at = -1
    sample(key('compile', 'vfx-sequence', 'response'), 'negative burst time', invalidBurst, false)
    const report = await success(['inspect', ...args])
    assert.equal(report.value.sequence.peak, 24)
    const sampleAt = await success(['inspect', ...args, '--at', '500ms'])
    const frames = await success(['query', ...args, '--at', '500ms'])
    assert.deepEqual(sampleAt.value.frames, frames.value)
    const broken = structuredClone(frames)
    broken.value[1].index = -1
    sample(key('query', 'vfx-sequence', 'response'), 'negative burst index', broken, false)
    const invalid = request(['inspect', ...args, '--at', '0'])
    invalid.arguments.inspector = 'panel.json'
    sample(key('inspect', 'vfx-sequence', 'command'), 'summary inspection and frame', invalid, false)
  }
  {
    const args = ['emission', '-f', examples + 'deck.emission.json']
    const raw = [
      'create',
      'emission',
      '--space',
      'Deck',
      '--normal',
      '[0,1,0]',
      '--position',
      '[2,0.03,-1]',
      '--seed',
      '1234',
    ]
    const declared = await success(raw)
    await success(['validate', ...args])
    await success(['validate', ...args, '--pass-through'])
    const report = await success(['inspect', ...args])
    assert.deepEqual(declared.value, report.value.input)
    const sampled = await success([
      'query',
      'surface',
      '-f',
      examples + 'ramp.surface.json',
      '--point',
      examples + 'dock.point.json',
    ])
    const data = { ...env, stdin: async () => JSON.stringify(sampled.value) }
    const fromPoint = await success(['create', 'emission', '--point', '-', '--seed', '0'], data)
    const moved = await success(['compose', ...args, '--point', '-', '--seed', '0'], data)
    assert.deepEqual(fromPoint.value, moved.value)
    await success(['compose', ...args, '--seed', '0'])
    const conflict = request(raw)
    conflict.arguments.point = 'sample.json'
    sample(key('create', 'emission', 'command'), 'two sources of the surface', conflict, false)
    const truncated = request(raw)
    truncated.arguments.position.pop()
    sample(key('create', 'emission', 'command'), 'XYZ needs three numbers', truncated, false)
    const empty = request(['compose', ...args, '--seed', '0'])
    delete empty.arguments.seed
    sample(key('compose', 'emission', 'command'), 'missing edit', empty, false)
    const invalid = structuredClone(report)
    invalid.value.input.seed = 2 ** 32
    sample(key('inspect', 'emission', 'response'), 'seed outside uint32', invalid, false)
  }
  {
    const args = ['vfx', '-f', examples + 'spray.vfx.yaml']
    const impact = [...args, '--emission', examples + 'deck.emission.json']
    const fresh = ['create', 'vfx', 'Metal']
    const preset = ['create', 'vfx-layer', 'water', '--preset']
    const sparks = await success([...preset, 'sparks', '--count', '6'])
    const dust = await success([...preset, 'dust'])
    await success([...preset, 'flash'])
    await success(fresh)
    await success([...fresh, '--base', 'impact', '--with', args[2]])
    const change = await success(['compose', ...args, '--replace', '-'], {
      ...env,
      stdin: async () => JSON.stringify(sparks.value),
    })
    assert.deepEqual(change.value.parts.at(-1).layer, sparks.value)
    await success(['compose', ...args, '--remove', 'ripple'])
    await success([...fresh, '--with', '-'], { ...env, stdin: async () => JSON.stringify([dust.value]) })
    const fixed = request([...preset, 'flash'])
    fixed.arguments.count = 3
    sample(key('create', 'vfx-layer', 'command'), 'single stationary flash', fixed, false)
    const conflict = request(['compose', ...args, '--remove', 'ripple'])
    conflict.arguments.replace = 'layer.json'
    sample(key('compose', 'vfx', 'command'), 'cannot remove and replace at once', conflict, false)
    const layers = await success(['get', 'vfx-layer', ...args.slice(1)])
    const drops = sprayInputs({ parts: layers.value })
    for (const [, argv, expected] of drops.examples) {
      const result = await success(argv, {
        ...env,
        read: async (file) => drops.files.get(file) ?? env.read(file),
      })
      assert.deepEqual(result.value, expected)
    }
    const missingMotion = request(drops.examples[3][1])
    delete missingMotion.arguments.motion
    sample(key('create', 'vfx-layer', 'command'), 'paint alone', missingMotion, false)
    const noGravity = request(drops.examples[0][1])
    delete noGravity.arguments.acceleration
    sample(key('create', 'vfx-motion', 'command'), 'spray missing acceleration', noGravity, false)
    const extra = request(['create', 'vfx-motion', 'stationary'])
    extra.arguments.speed = 'drop-speed.json'
    sample(key('create', 'vfx-motion', 'command'), 'stationary speed', extra, false)
    const explained = await success(['explain', ...args])
    assert.deepEqual(explained.value.layers[1].source.source, ['parts', 1])
    for (const emit of ['motion', 'appearance', 'radius', 'opacity', 'layer']) {
      const part = await success(['export', 'vfx-layer', 'water', ...args.slice(1), '--emit', emit])
      if (emit === 'layer') assert.deepEqual(part.value, layers.value[1])
    }
    const missingRange = structuredClone(explained)
    delete missingRange.value.steps[0].source.end
    sample(key('explain', 'vfx', 'response'), 'range needs an exclusive end', missingRange, false)
    const badMotion = structuredClone(layers)
    badMotion.value[1].motion.count = 0
    sample(key('get', 'vfx-layer', 'response'), 'empty spray', badMotion, false)
    await success(['validate', ...args])
    await success(['validate', ...args, '--pass-through'])
    for (const emit of ['ir', 'order', 'layers', 'steps'])
      await success(['compile', ...args, '--emit', emit])
    await success(['inspect', ...args])
    const frame = await success(['inspect', ...impact, '--at', '250ms'])
    const wave = await success(['query', ...impact, '--at', '510ms'])
    const buf = await success(['query', ...impact, '--at', '250ms', '--emit', 'columns'])
    assert.equal(wave.value.layers[0].id, 'ripple')
    assert.deepEqual(buf.value.positions.slice(3, 6), frame.value.frame.layers[0].points[0].position)
    const bad = structuredClone(buf)
    bad.value.ages[0] = -0.25
    sample(key('query', 'vfx', 'response'), 'inactive age is exactly -1', bad, false)
    const invalid = request(['inspect', ...impact, '--at', '0.25'])
    delete invalid.arguments.emission
    sample(key('inspect', 'vfx', 'command'), 'no clock without an emission', invalid, false)
    const both = request(['inspect', ...impact])
    both.arguments.inspector = 'text.inspector.yaml'
    sample(key('inspect', 'vfx', 'command'), 'choose a panel or a frame', both, false)
  }
  {
    const args = ['surface', '-f', examples + 'ramp.surface.json']
    const pointFile = examples + 'dock.point.json'
    const columns = examples + 'dock.route.yaml'
    const ok = await success(['validate', ...args])
    await success(['validate', ...args, '--pass-through'])
    const surface = await success(['compile', ...args])
    const fieldData = ['--field', 'dock-field.json']
    const radiusData = ['--radius', 'distance.json']
    const shape = {
      ...env,
      read: async (file) => {
        if (file === fieldData[1]) return JSON.stringify(surface.value.field)
        if (file === radiusData[1]) return JSON.stringify(surface.value.radius)
        return env.read(file)
      },
    }
    const built = await success(['create', 'surface', '-f', fieldData[1], ...radiusData], shape)
    assert.deepEqual(built.value, surface.value)
    for (const patch of [fieldData, radiusData, [...fieldData, ...radiusData]]) {
      const composed = await success(['compose', ...args, ...patch], shape)
      assert.deepEqual(composed.value, surface.value)
    }
    const emptyPatch = request(['compose', ...args, ...fieldData])
    delete emptyPatch.arguments.field
    sample(key('compose', 'surface', 'command'), 'missing replacement', emptyPatch, false)
    const invalidGrid = structuredClone(built)
    invalidGrid.value.field.unit = 'degC'
    sample(key('create', 'surface', 'response'), 'height must have a length unit', invalidGrid, false)
    const info = await success(['inspect', ...args])
    assert.deepEqual(ok.value.radius, info.value.surface.radius)
    for (const key of ['field', 'radius']) {
      const data = await success(['export', ...args, '--emit', key])
      assert.deepEqual(data.value, surface.value[key])
    }
    const point = await success(['query', ...args, '--point', pointFile])
    const path = await success(['query', ...args, '--columns', columns])
    assert.deepEqual(path.value.normals.slice(3, 6), point.value.normal)
    for (const [type, file, at] of [
      ['surface', args[2], pointFile],
      ['field', examples + 'ridge.air.json', examples + 'ridge.point.json'],
    ]) {
      const tool = await success(['create', 'inspection', 'Sites', '--base', type])
      const inspect = ['inspect', type, '-f', file]
      const host = { ...env, stdin: async () => JSON.stringify(tool.value) }
      const panel = await success([...inspect, '--inspector', '-'], host)
      const single = await success([...inspect, '--point', at])
      const wrong = structuredClone(panel)
      delete wrong.value.inspection.values
      sample(key('inspect', type, 'response'), 'inspector values required', wrong, false)
      const conflict = request([...inspect, '--inspector', '-'])
      conflict.arguments.point = at
      sample(key('inspect', type, 'command'), 'point and inspector', conflict, false)
      const tooMany = structuredClone(single)
      tooMany.value.inspection = panel.value.inspection
      sample(key('inspect', type, 'response'), 'cannot report values and a point', tooMany, false)
    }
    const tooShort = structuredClone(point)
    tooShort.value.normal.pop()
    sample(key('query', 'surface', 'response'), 'missing normal component', tooShort, false)
    const invalidRadius = structuredClone(info)
    invalidRadius.value.surface.radius.value = 0
    sample(key('inspect', 'surface', 'response'), 'zero sampling radius', invalidRadius, false)
    const mixed = request(['query', ...args, '--point', pointFile])
    mixed.arguments.columns = columns
    sample(key('query', 'surface', 'command'), 'point and columns', mixed, false)
  }
  const missingZ = structuredClone(lookup)
  delete missingZ.value.steps[0].z
  sample(key('connect', 'field', 'response'), 'missing second signal', missingZ, false)
  const many = [
    'query',
    'field',
    '-f',
    examples + 'ridge.air.json',
    '--columns',
    examples + 'ridge.route.yaml',
  ]
  const observations = await success(many)
  assert.deepEqual(observations.value, { unit: 'degC', values: [-10, 1.5, 8] })
  for (const bad of [
    ['--emit', 'measure'],
    ['--point', examples + 'ridge.point.json'],
  ]) {
    sample(key('query', 'field', 'command'), 'mixed sampling modes', request([...many, ...bad]), false)
  }
  const outside = await execute(
    request(['query', 'field', '-f', examples + 'ridge.air.json', '--point', '-']),
    {
      ...env,
      stdin: async () => JSON.stringify({ space: { id: 'Ridge', unit: 'm' }, x: 0, z: 8 }),
    },
    registry,
  )
  assert.equal(outside.error.code, 'field.outside')
  const [location] = outside.locations
  sample(key('query', 'field', 'response'), 'coordinate error', outside, true)
  {
    const issue = {
      kind: 'invariant',
      phase: 'compile',
      code: 'source.invalidProjection',
      path: ['compose', 0, 'options'],
      context: {},
    }
    for (const valid of [true, false])
      sample(
        key('create', 'game', 'response'),
        'optional projection error',
        {
          ...outside,
          locations: [{ ...location, projectionError: valid ? issue : { ...issue, path: [-1] } }],
        },
        valid,
      )
  }
  sample(
    key('query', 'field', 'response'),
    'invalid source range',
    { ...outside, locations: [{ ...location, start: { ...location.start, line: 0 } }] },
    false,
  )
  await success(['compile', 'signals', '-f', examples + 'gravity.signals.yaml'])
  await success(['compose', 'measure', 'convert', '-f', examples + 'cruise.measure.yaml', '--to', 'm/s'])
  const meter = request(['query', 'meter', '-f', examples + 'music.meter.yaml', '--pcm', 'track.raw'])
  for (const encoding of [undefined, 'document', 'f32le', 'unknown'])
    for (const rate of [true, false])
      for (const channels of [true, false]) {
        const args = {
          ...meter.arguments,
          ...(encoding && { encoding }),
          ...(rate && { sampleRate: 48000 }),
          ...(channels && { channels: 2 }),
        }
        const valid =
          encoding === 'f32le' ? rate && channels : encoding !== 'unknown' && !rate && !channels
        sample(
          key('query', 'meter', 'command'),
          JSON.stringify(args),
          { ...meter, arguments: args },
          valid,
        )
      }
  for (const op of ['convert', 'sum']) {
    const command = request(['compose', 'measure', op, '--stdin'])
    for (const to of [true, false])
      for (const right of [true, false]) {
        const args = {
          ...command.arguments,
          ...(to && { to: 'm' }),
          ...(right && { with: 'distance.json' }),
        }
        sample(
          key('compose', 'measure', 'command'),
          JSON.stringify(args),
          { ...command, arguments: args },
          op === 'convert' ? to && !right : !to && right,
        )
      }
  }
  for (const [argv, valid] of [
    [['create', 'recording', '-f', 'game.yaml', '--step', '1s'], true],
    [['create', 'recording', '-f', 'game.yaml', '--step', '1s', '--frequency', '1'], false],
    [['create', 'recording', '-f', 'game.yaml', '--window', '1s'], false],
    [['create', 'recording', '-f', 'game.yaml', '--frequency', '1', '--window', '1s'], true],
    [['create', 'port', 'Probe.x', '--direction', 'input', '--cadence', 'motion', '--stdin'], false],
    [
      [
        'create',
        'port',
        'Probe.x',
        '--direction',
        'input',
        '--cadence',
        'motion',
        '--frequency',
        '60',
        '--stdin',
      ],
      true,
    ],
  ]) {
    const command = request(argv)
    sample(key(command.verb, command.resource.kind, 'command'), argv.join(' '), command, valid)
  }
  execFileSync('go', ['build', '-mod=readonly', '-o', file, '../../tests/check-schemas.go'], {
    cwd: join(root, 'tools/game-data'),
    env: {
      ...process.env,
      GOCACHE: join(reports, 'go-build'),
      GOWORK: 'off',
      GOTOOLCHAIN: 'local',
      GOPROXY: 'off',
    },
  })
  const summary = execFileSync(file, [], { cwd, input: JSON.stringify(cases), encoding: 'utf8' })
  const accepted = cases.filter((c) => c.valid).length
  assert.equal(
    summary.trim(),
    schemas.size +
      ' schemas compiled, ' +
      accepted +
      ' accepted, ' +
      (cases.length - accepted) +
      ' rejected',
  )
  process.stdout.write(summary)
} finally {
  await rm(stage, { recursive: true, force: true })
}
