import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { parse } from 'yaml'
import { integerInput, sweep, sphere } from '../../../src/engine/domains/index.js'
import { chunk, compileStreaming, grid, meters, streaming } from '../../../src/engine/streaming/index.js'
import {
  bounds,
  component,
  entity,
  game,
  increment,
  payload,
  ref,
  when,
  event,
} from '../../../src/engine/composition/index.js'
import { memoryStore } from '../../../src/engine/persistence/index.js'
import { cli, root } from './process.js'

const point = { kind: 'focus', x: -1, z: 0 }
const gate = game(
  entity(
    'Gate',
    component('x', 0.5, bounds(0, 10)),
    component('passes', 0),
    when(event('enter'), increment('passes', payload())),
  ),
)
const pass = streaming(
  'Pass',
  grid(meters(10), 1),
  chunk('road', -1, 0, game()),
  chunk('east', 0, 0, gate, sphere('Gate', [ref('Gate', 'x'), 0, 3], 0.75)),
)
const op = sweep('visit', 'enter', {
  from: [-2, 0, 3],
  to: [5, 0, 3],
  radius: 0.25,
  input: integerInput(1, 3),
})
const base = 'packages/cli/examples/'
const map = base + 'pass.streaming.yaml'
const samples = base + 'pass.actions.yaml'
const route = ['replay', 'streaming', '-f', map, '--actions']
const probe = { kind: 'probe', sweep: op }
const act = { kind: 'act', sweep: op, value: 2 }
test('a boundary probe reads the first world-space contact, dispatches one input and resumes the updated counter', async () => {
  assert.deepEqual(parse(await readFile(root + map, 'utf8')), pass)
  const { steps } = cli([...route, samples, '--read-only']).value
  const host = compileStreaming(pass).open(memoryStore())
  try {
    assert.ok((await host.focus(-1, 0)).ok)
    const seen = host.probe(op)
    assert.ok(seen.ok)
    assert.deepEqual(steps[1].hit, seen.value)
    assert.deepEqual(steps[1].hit.point, [-0.25, 0, 3])
    assert.equal(steps[1].hit.chunk, 'east')
    assert.equal(steps[2].value, 0)
    assert.deepEqual(host.act(op, 2), seen)
    assert.deepEqual(steps[3].hit, seen.value)
    assert.equal(steps[4].value, 2)
    assert.deepEqual(steps[6].resumed, ['road', 'east'])
    assert.equal(steps[7].value, 2)
  } finally {
    host.discard()
  }
})

test('dormant bodies do not trigger implicit loading, missed probes stay null and invalid overrides target the correct operand', async () => {
  const bad = (...steps: unknown[]) => cli([...route, '-'], 1, JSON.stringify(steps))
  const hidden = bad({ ...point, x: -15 }, act)
  assert.equal(hidden.error.code, 'stream.unloaded')
  assert.equal(hidden.error.context.chunk, 'east')
  assert.deepEqual(hidden.observed.active, ['road'])
  assert.equal(hidden.locations[0].file, map)
  assert.deepEqual(hidden.locations[0].source, ['chunks', 1, 'bodies', 0])
  const miss = { ...op, from: [-2, 20, 3], to: [5, 20, 3] }
  const noHit = bad(point, { ...probe, sweep: miss }, { ...act, sweep: miss })
  assert.equal(noHit.error.code, 'physics.miss')
  assert.equal(noHit.observed.steps[1].hit, null)
  assert.deepEqual(noHit.locations[0].source, [2, 'sweep'])
  const wrong = bad(point, { ...act, value: 4 })
  assert.equal(wrong.error.code, 'domain.argument')
  assert.deepEqual(wrong.error.path, ['value'])
  assert.deepEqual(wrong.locations[0].source, [1, 'value'])
  const invalid = bad(point, { ...act, sweep: { ...op, from: [ref('Gate', 'x'), 0, 3] } })
  assert.equal(invalid.error.code, 'stream.worldPoint')
  assert.deepEqual(invalid.locations[0].source, [1, 'sweep', 'from', 0])
  const malformed = bad(point, { ...probe, sweep: { ...op, radius: -1 } })
  assert.equal(malformed.error.code, 'schema.invalid')
  assert.deepEqual(malformed.locations[0].source, [1, 'sweep', 'radius'])
  assert.equal(malformed.observed, undefined)
  const missing = bad(point, { ...act, sweep: { ...op, event: 'unknown' } })
  assert.equal(missing.error.code, 'domain.event')
  assert.deepEqual(missing.locations[0].source, [1, 'sweep', 'event'])
})
