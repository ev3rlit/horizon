import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { parse } from 'yaml'
import { z } from 'zod'
import {
  atomic,
  component,
  compileGame,
  detail,
  entity,
  errorDetails,
  errorDetailLimit,
  event,
  game,
  increment,
  reason,
  ref,
  reject,
  sequence,
  when,
} from '../../../src/engine/composition/index.js'
import { responseSchema } from '../src/index.js'
import { cli, processRun, root } from './process.js'
import { project, pin } from './sessions.js'

const story = readFileSync(root + 'packages/cli/examples/archery.scenario.yaml', 'utf8')
const plugins = 'packages/cli/examples/archery.plugins.yaml'
const args = ['simulate', 'scenario', '--plugins', plugins, '--at', '625ms', '--stdin']
const early = story.replace('at: 250ms', 'at: 249.999ms')
const facts = { readyAt: 250000, remainingTicks: 1 }

test('rejecting one microsecond early produces a reusable failure envelope in JSON, YAML and the saved error reader', () => {
  const value = cli(args, 1, early)
  assert.equal(value.error.code, 'ability.cooldown')
  assert.deepEqual(errorDetails(value.error), facts)
  assert.deepEqual(value.locations[0].details, facts)
  assert.deepEqual(responseSchema.parse(value), value)
  const exported = cli([
    'get',
    'schema',
    'response',
    '--verb',
    'simulate',
    '--resource',
    'scenario',
  ]).value
  assert.ok(z.fromJSONSchema(exported).safeParse(value).success)
  const json = JSON.stringify(value)
  const extracted = processRun(['validate', 'error', '--stdin', '--pass-through'], json)
  assert.equal(extracted.status, 0, extracted.stderr)
  assert.deepEqual(JSON.parse(extracted.stdout), value.error)
  const explanation = cli(['explain', 'error', '--stdin'], 0, json).value
  assert.deepEqual(explanation.diagnostics[0].context.details, facts)
  assert.deepEqual(explanation.locations, value.locations)
  const yaml = processRun([...args, '--format', 'yaml'], early)
  assert.equal(yaml.status, 1, yaml.stderr)
  assert.deepEqual(parse(yaml.stdout).locations, value.locations)
  assert.deepEqual(
    cli(['explain', 'error', '--stdin', '--input-format', 'yaml'], 0, yaml.stdout).value.locations,
    value.locations,
  )
  const plain = processRun(args, early)
  assert.equal(plain.status, 1)
  assert.equal(plain.stdout, '')
  assert.match(plain.stderr, /ability\.cooldown .*readyAt=250000 .*remainingTicks=1/)
})

test('only bounded numeric identifier maps qualify as captured location values', () => {
  const denied = cli(args, 1, story.replace('cost: 3', 'cost: 9'))
  assert.deepEqual(denied.locations[0].details, { available: 8, required: 9 })
  const loc = denied.locations[0]
  const spec = cli(['get', 'schema', 'source-location']).value.properties.details
  assert.equal(spec.maxProperties, errorDetailLimit)
  const maximum = Object.fromEntries(
    Array.from({ length: errorDetailLimit }, (_, i) => ['field' + i, i]),
  )
  for (const details of [maximum, {}, { health: 0, price: -0.25 }]) {
    loc.details = details
    assert.ok(responseSchema.safeParse(denied).success)
  }
  for (const details of [
    { ...maximum, extra: 1 },
    { 'bad.key': 2 },
    { cost: 'secret' },
    { cost: null },
    [1, 2],
    null,
  ]) {
    loc.details = details
    assert.equal(responseSchema.safeParse(denied).success, false)
  }
  const refused = cli(['explain', 'error', '--stdin'], 1, JSON.stringify(denied))
  assert.equal(refused.error.code, 'schema.invalid')
})

test('the rejected session reports the value before atomic rollback while retaining the original stored state', async (t) => {
  const { call, content, session, flags } = await project(t)
  const source = game(
    entity(
      'Mill',
      component('grain', 7),
      when(
        event('buy'),
        atomic(
          sequence(
            increment('grain', -2),
            reject(reason('mill.short', detail('available', ref('grain')), detail('required', 8))),
          ),
        ),
      ),
    ),
  )
  const created = call(['create', 'session', 'summit', '--stdin'], 0, JSON.stringify(source)).value
  const before = await content()
  const run = compileGame(source).prepare()
  const send = ['send', 'event', 'buy', ...session, ...pin(created.revision)]
  try {
    const rejected = run.trySend('buy')
    assert.ok(!rejected.ok)
    assert.deepEqual(errorDetails(rejected.error), { available: 5, required: 8 })
    assert.equal(run.read(ref('Mill', 'grain')), 7)
    for (const suffix of [[], ['--dry-run', '--read-only']]) {
      const issue = call([...send, ...suffix], 1)
      assert.deepEqual(issue.error, rejected.error)
      assert.equal(await content(), before)
    }
    const plain = processRun([...send, ...flags])
    assert.equal(plain.status, 1)
    assert.match(plain.stderr, /available=5 .*required=8/)
    assert.equal(await content(), before)
  } finally {
    run.dispose()
  }
})
