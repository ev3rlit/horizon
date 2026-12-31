import assert from 'node:assert/strict'
import test from 'node:test'
import { z } from 'zod'
import * as observation from 'everlight-engine/observation'
import * as representation from '@everlight/rendering/representation'

const source = {
  canopy: {
    provides: ['sourceId', 'coverage'],
    conditions: { area: 'projected' },
    bounds: { coverageAbs: { value: 0.01, proof: 'bound' as const } },
  },
}
const document = {
  version: 1,
  subject: 'grove',
  offers: [
    { id: 'a', use: 'surface.direct@1', from: 'canopy', options: {} },
    { id: 'b', use: 'survey.scale@1', from: 'a', options: { factor: 2 } },
    { id: 'c', use: 'survey.scale@1', from: 'b', options: { factor: 1 } },
  ],
  demands: [
    { id: 'inspect', requires: ['sourceId'] },
    {
      id: 'survey',
      requires: ['coverage'],
      max: { coverageAbs: 0.02 },
      conditions: { area: 'projected' },
    },
  ],
}
let runs = 0
const providers = {
  'surface.direct@1': representation.direct,
  'survey.scale@1': representation.provider(
    z.strictObject({ factor: z.number().positive() }),
    ({ factor }, [s]) => ({
      provides: ['coverage'],
      lost: ['sourceId'],
      conditions: s.conditions!,
      bounds: { coverageAbs: representation.transformBound(s, 'coverageAbs', factor, 0)! },
    }),
    ({ factor }, [value]) => {
      runs++
      return factor * Number(value)
    },
  ),
}
const compile = (d: unknown) => representation.compile(d, source, providers)

test('R0 | immutable versioned calls round-trip and share only dependencies reached by the reader', () => {
  const p = compile(document),
    original = JSON.stringify(document)
  assert.equal(p.hash, compile(JSON.stringify(p.source)).hash)
  const edit = structuredClone(document)
  edit.offers[2].options.factor = 4
  assert.notEqual(p.hash, compile(edit).hash)
  assert.equal(original, JSON.stringify(document))
  assert.deepEqual(p.affected(['soil']), [])
  assert.deepEqual(p.affected(['canopy']), ['a', 'b', 'c'])
  const grant = observation.authorize({
    id: 'survey',
    scope: 'play',
    generation: 1,
    fields: ['canopy'],
    span: [0, 20],
  })
  const read = observation.pin(
    {
      source: 'live',
      scope: 'play',
      generation: 1,
      revision: 42,
      at: 5,
      committedThrough: 5,
      values: { canopy: 0.25 },
    },
    grant,
  )
  assert(read.ok)
  assert.deepEqual(p.evaluate(read.value, ['a']), [0.25])
  assert.equal(runs, 0)
  assert.deepEqual(p.evaluate(read.value, ['c', 'b']), [0.5, 0.5])
  assert.equal(runs, 2)
  grant.revoke()
  assert.throws(() => p.evaluate(read.value, ['c']))
  assert.equal(runs, 2)
})

test('R0 | unknown options, duplicate producers, hidden inputs, cycles, unsupported calls, lost identity', () => {
  for (const patch of [
    { options: { surprise: 3 } },
    { from: 'c' },
    { from: 'missing' },
    { use: 'survey.scale@2' },
    { id: 'b' },
  ]) {
    assert.throws(() =>
      compile({
        ...document,
        offers: [{ ...document.offers[0], ...patch }, ...document.offers.slice(1)],
      }),
    )
  }
  const resurrect = representation.provider(
    z.strictObject({}),
    () => ({ provides: ['sourceId'] }),
    () => 7,
  )
  assert.throws(() =>
    representation.compile(
      {
        ...document,
        offers: [...document.offers, { id: 'lie', from: 'b', use: 'fake@1', options: {} }],
      },
      source,
      { ...providers, 'fake@1': resurrect },
    ),
  )
  assert.throws(() =>
    compile({ ...document, demands: [{ id: 'game', requires: ['id'], max: { lag: NaN } }] }),
  )
})

test('R2 | unknown, stale, estimated and incompatible evidence never prove a guaranteed output', () => {
  const p = compile(document),
    [inspect, survey] = p.source.demands.map(representation.requirement)
  const s = p.offers[1].supply
  assert(observation.match(survey, s).ok)
  const reason = (d: observation.Requirement, s: observation.Supply, lag = 0) =>
    observation.match(d, s, lag).reasons.map((r) => r.kind)
  assert.deepEqual(reason(inspect, s), ['lost'])
  assert.deepEqual(reason(survey, s, 1), ['stale'])
  assert.deepEqual(reason(survey, { ...s, conditions: { area: 'surface' } }), ['condition'])
  assert.deepEqual(reason(survey, { ...s, bounds: {} }), ['unknown'])
  assert.deepEqual(reason(survey, { ...s, bounds: { coverageAbs: { proof: 'estimate', value: 0 } } }), [
    'estimate',
  ])
  assert.deepEqual(reason(survey, { ...s, bounds: { coverageAbs: { proof: 'bound', value: 0.03 } } }), [
    'limit',
  ])
  assert.deepEqual(reason(survey, { ...s, bounds: { coverageAbs: { proof: 'bound', value: -1 } } }), [
    'invalid',
  ])
  assert.deepEqual(
    [
      observation.atLeast([0.63, 0.67], 0.6),
      observation.atLeast([0.53, 0.57], 0.6),
      observation.atLeast([0.59, 0.63], 0.6),
    ],
    [true, false, null],
  )
})
