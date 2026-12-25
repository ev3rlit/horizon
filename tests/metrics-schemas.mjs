import assert from 'node:assert/strict'
import {
  compileMetrics,
  counter,
  increment,
  mark,
  metricProcessor,
} from '../packages/engine/src/metrics/index.ts'
import { call, literal, read } from '../packages/engine/src/context/index.ts'
import { standardSchemas } from '../packages/engine/src/schemas/index.ts'

export function metricExamples(accept, reject) {
  const program = {
    version: 1,
    clock: 'simulation',
    scope: 'player',
    instruments: [counter('combat.kills', { labels: ['region'], retention: 15 })],
    views: [
      {
        id: 'quest',
        metric: 'combat.kills',
        labels: { region: 'forest' },
        op: 'increase',
        since: 'accept',
      },
    ],
    derived: [{ id: 'bonus', value: call('times', read('quest'), literal(2)) }],
    alerts: [{ id: 'complete', view: 'quest', when: 'atLeast', threshold: 3, once: true }],
    recordings: [{ view: 'bonus', retention: 60 }],
  }
  const write = increment('combat.kills', { region: 'forest' }, 3)
  const session = compileMetrics(program).create('Ranger')
  session.commit(4, [mark('accept', 1), write])
  const snapshot = session.snapshot()
  const collection = metricProcessor().declare({
    owner: 'Ranger',
    program,
    collectors: [
      { output: 'hunt', write },
      { output: 'start', write: { kind: 'mark', name: 'accept' } },
    ],
    samples: [{ view: 'quest', component: 'kills', empty: 0 }],
  }).processors[0].parameters
  assert.equal(standardSchemas.match(snapshot.kind)?.id, 'metricSnapshot')
  assert.equal(standardSchemas.match(collection.kind)?.id, 'metricCollector')
  for (const [schema, input, label, mutate] of [
    [
      'metrics',
      program,
      'positive recording horizon',
      (d) => {
        d.recordings[0].retention = 0
      },
    ],
    [
      'metrics',
      program,
      'unsupported time unit',
      (d) => {
        d.instruments[0].unit = 'frames'
      },
    ],
    [
      'metrics',
      program,
      'no dynamic code in a derived expression',
      (d) => {
        d.derived[0].value = { run: 'code' }
      },
    ],
    [
      'metrics',
      program,
      'unknown reduction',
      (d) => {
        d.views[0].op = 'script'
      },
    ],
    [
      'metricWrite',
      write,
      'label values are strings',
      (d) => {
        d.labels.region = 32
      },
    ],
    [
      'metricWrite',
      mark('accept', 1),
      'positive instance generation',
      (d) => {
        d.generation = 0
      },
    ],
    [
      'metricCollector',
      collection,
      'wall time cannot drive a game',
      (d) => {
        d.program.clock = 'wall'
      },
    ],
    [
      'metricCollector',
      collection,
      'output or a literal value',
      (d) => {
        d.collectors[0].write.value = 'payload'
      },
    ],
    [
      'metricBindings',
      [{ view: 'quest', key: 'hud.progress', empty: 0 }],
      'no anonymous UI writes',
      (d) => {
        delete d[0].key
      },
    ],
    [
      'metricSnapshot',
      snapshot,
      'valid sequence number',
      (d) => {
        d.fired[0].sequence = 0
      },
    ],
    [
      'metricSnapshot',
      snapshot,
      'whole microsecond timestamps',
      (d) => {
        d.channels[0].history[0].tick = 0.1
      },
    ],
    [
      'metricSnapshot',
      snapshot,
      'numeric or unknown chart values',
      (d) => {
        d.recordings[0].points[0].value = true
      },
    ],
  ]) {
    const validator = standardSchemas.validator(schema)
    assert.ok(validator.safeParse(input).success, label)
    const bad = structuredClone(input)
    mutate(bad)
    assert.equal(validator.safeParse(bad).success, false, label)
    accept(schema, input)
    reject(schema, input, label, mutate)
  }
}
