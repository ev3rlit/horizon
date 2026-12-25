import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { z } from 'zod'
import { declarationReader } from '../packages/engine/src/authoring'
import {
  calendar,
  clock,
  duration,
  inZone,
  instant,
  rate,
  seconds,
  shift,
} from '../packages/engine/src/chrono'
import {
  component,
  compose,
  cue,
  defineFeature,
  emit,
  entity,
  event,
  library,
  payload,
  ref,
  set,
  when,
  type Output,
} from '../packages/engine/src/composition'
import { byKey, follow, openCatalogs, rows } from '../packages/engine/src/game-data'
import {
  compileScenario,
  cueAt,
  cuesFrom,
  scenario,
  scenarioSchema,
} from '../packages/engine/src/scenario'
import { gameFeatures as features } from '../works/library'
import catalog from '../works/data/catalog.json' with { type: 'json' }

const data = openCatalogs(catalog, 1)
const dawn = instant('2026-12-19T08:00:00+09:00', inZone('Asia/Seoul'))
const config = { clock: clock(dawn, rate('1h')), seed: 13761, schemaVersion: 1 }
const people = rows('travellers')
const orders = cuesFrom(follow(people, 'Orders'))
const group = compose(
  features.from('traveller', people),
  features.use('crosswind', { interval: 2, cooling: 10 }),
)
const spec = scenario(config, group, orders)
const compile = (doc: unknown) => compileScenario(doc, { features, data })
const text = readFileSync('works/expedition.scenario.yaml', 'utf8')

test('TypeScript, YAML, JSON and the self-contained IR agree across time, relations and feature expansion', () => {
  const reader = declarationReader(compile)
  const a = compile(spec)
  assert.deepEqual(a.ir, reader.yaml(text).ir)
  assert.deepEqual(a.ir, reader.json(JSON.stringify(spec)).ir)
  const isolated = compileScenario(JSON.parse(JSON.stringify(a.ir)))
  assert.deepEqual(isolated.ir, a.ir)
  assert.deepEqual(isolated.plan.graph, a.plan.graph)
  assert.ok(Object.isFrozen(a.ir.inputs[0]))
  assert.ok(!('compose' in a.ir) && !('schemaVersion' in a.ir))
  assert.deepEqual(a.ir.inputs, [
    cue(seconds(2.5), 'shelter', 1, 'Scout'),
    cue(seconds(4.5), 'shelter', 1, 'Porter'),
  ])
  assert.equal(a.elapsedAt(instant(dawn, shift('5h30m'))), 5.5)
  for (const story of [a, isolated]) {
    const outputs: Output[] = []
    const run = story.create({ onEmit: (o) => outputs.push(o) })
    run.advanceTo(story.elapsedAt('2026-12-19T13:30:00+09:00'))
    assert.equal(run.read(ref('Scout', 'speed')), 3.2)
    assert.equal(run.read(ref('Porter', 'insulation')), 15)
    assert.deepEqual(
      outputs.map((o) => [o.time, o.entity, o.name]),
      [[5.5, 'Scout', 'cold']],
    )
    run.advanceTo(7)
    assert.equal(run.read(ref('Porter', 'insulation')), 0)
    assert.equal(story.create().time, 0)
  }
  assert.deepEqual(
    scenarioSchema.toJSONSchema({ io: 'input' }),
    JSON.parse(readFileSync('docs/schemas/scenario.schema.json', 'utf8')),
  )
})

test('A library unrelated to the example games composes DST, instants, elapsed time and same-tick ordering', () => {
  const tools = library({
    gauge: defineFeature(z.strictObject({ id: z.string() }), ({ id }) =>
      entity(
        id,
        component('level', 0),
        when(event('reading'), emit('previous', ref('level')), set('level', payload())),
      ),
    ),
  })
  const noon = instant('2025-03-08T17:00:00Z', inZone('America/New_York'))
  const original = scenario(
    { clock: clock(noon, rate('1h')) },
    tools.use('gauge', { id: 'Snow' }),
    cueAt(instant(noon, calendar({ days: 1 })), 'reading', 1),
  )
  const variant = scenario(
    original,
    cueAt(duration('5s'), 'reading', 2),
    cueAt('2025-03-09T16:00:00Z', 'reading', 3),
    cueAt('23s', 'reading', 4),
    cueAt(instant(noon, shift('23h1ns')), 'reading', 5),
  )
  const program = compileScenario(variant, { features: tools })
  assert.equal(original.inputs.length, 1)
  assert.deepEqual(
    program.ir.inputs.map((c) => [c.at, c.value]),
    [
      [5, 2],
      [23, 1],
      [23, 3],
      [23, 4],
      [23.000001, 5],
    ],
  )
  const values: number[] = []
  const sim = program.create({ onEmit: (o) => values.push(o.value) })
  sim.advanceTo(24)
  assert.deepEqual(values, [0, 2, 1, 3, 4])
  assert.equal(sim.read(ref('Snow', 'level')), 5)
})

test('Invalid catalog versions, empty queries, malformed feature rows, wrong targets and early instants point to the source', () => {
  assert.throws(() => compileScenario(spec, { features }), /compose.0.from/)
  assert.throws(() => compileScenario(spec, { data }), /compose/)
  assert.throws(() => compile({ ...spec, schemaVersion: 2 }), /schemaVersion/)
  assert.throws(() => compile(scenario({ clock: config.clock }, group)), /schemaVersion/)
  assert.throws(
    () => compile(scenario(config, features.from('traveller', byKey('travellers', 'Missing')))),
    /compose.0.from/,
  )
  assert.throws(
    () => compile(scenario(config, group, cueAt('1s', 'shelter', 1, 'Other'))),
    /inputs.0.event/,
  )
  assert.throws(
    () => compile(scenario(config, group, cueAt(instant(dawn, shift('-1ns')), 'shelter'))),
    /inputs.0.at/,
  )
  assert.throws(() => compile(scenario(config, group, cueAt('1ns', 'shelter'))), /inputs.0.at/)
  const mod = structuredClone(catalog)
  const porter = mod.rows.find((item) => item.id === 'Porter')!
  porter.pace = -2
  assert.throws(
    () => compileScenario(spec, { data: openCatalogs(mod), features }),
    (e: unknown) =>
      e instanceof z.ZodError &&
      e.issues.some((issue) => issue.path.join('.') === 'compose.0.from.1.pace'),
  )
  assert.throws(() => compileScenario({ ...compile(spec).ir, compose: [] }))
})
