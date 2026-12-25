import assert from 'node:assert/strict'
import { z } from 'zod'
import {
  component,
  createGameCompiler,
  defineFeature,
  emit,
  entity,
  event,
  expandGameWithHistory,
  increment,
  library,
  ok,
  publisher,
  ref,
  when,
} from '../packages/engine/src/composition/index.ts'
import { standardBindings } from '../packages/engine/src/schemas/index.ts'
import { compileTrials, trial, trials } from '../packages/engine/src/trials/index.ts'
import { normalized } from '../packages/engine/src/units/index.ts'

// Drive a real expansion, plan, publication and measurement through both
// the installed validators and a separate JSON Schema implementation.
export function kernelExamples(accept, reject) {
  const tank = defineFeature(z.strictObject({ id: z.string() }), ({ id }) => [
    entity(id, component('level', 0), when(event('fill'), increment('level', 1), emit('pour', 1))),
  ])
  const features = library({ tank })
  const { ir, history } = expandGameWithHistory(features, {
    version: 1,
    compose: [features.use('tank', { id: 'Cistern' })],
  })
  const telemetry = { level: 'detail', sampleEvery: 1, capacity: 256 }
  const { plan, report } = createGameCompiler().compile(ir, { telemetry })
  const spec = { stream: 'Ledger', policy: { kind: 'idempotent', capacity: 10 } }
  const events = []
  const sink = publisher(spec, (record) => {
    events.push(record)
    return ok(null)
  })
  const sim = plan.create({ publishers: [sink] })
  sim.send('fill')
  const target = ref('Cistern', 'level')
  const observed = sim.explainCause(target)
  const explanation = plan.explain({ topic: 'plan' })
  const choice = compileTrials(trials(ir, target, trial('Day', { through: 0 }))).select()
  assert.ok(observed.ok && explanation.ok && choice.ok)
  assert.equal(events.length, 1)
  const port = { clock: 'supply', space: 'scalar', range: normalized() }
  const samples = [
    [
      'connection',
      { source: { ...port, direction: 'output' }, target: { ...port, direction: 'input' } },
      (d) => {
        d.source.direction = 'send'
      },
    ],
    [
      'expansion',
      history,
      (d) => {
        d.steps[0].index = -1
      },
    ],
    [
      'compilation',
      report,
      (d) => {
        d.compiled[0].reason = 'guess'
      },
    ],
    [
      'publisher',
      spec,
      (d) => {
        d.policy.capacity = 0
      },
    ],
    [
      'publication',
      events[0],
      (d) => {
        delete d.key
      },
    ],
    [
      'explanation',
      explanation.value,
      (d) => {
        d.units[0].determinism = 'guessed'
      },
    ],
    [
      'telemetryOptions',
      telemetry,
      (d) => {
        d.sampleEvery = 0
      },
    ],
    [
      'telemetry',
      sim.telemetry(),
      (d) => {
        d.entries[0].state = 'published'
      },
    ],
    [
      'cause',
      observed.value,
      (d) => {
        d.coverage = 'inferred'
      },
    ],
    [
      'trialSchedule',
      choice.value,
      (d) => {
        d.join = 'unspecified'
      },
    ],
    [
      'signalEdit',
      { kind: 'remove', target },
      (d) => {
        delete d.target.component
      },
    ],
  ]
  for (const [schema, input, mutate] of samples) {
    const parse = (value) => standardBindings[schema].safeParse(value).success
    assert.ok(parse(input), schema)
    const invalid = structuredClone(input)
    mutate(invalid)
    assert.ok(!parse(invalid), schema)
    accept(schema, input, 'semantic kernel')
    reject(schema, input, 'invalid contract member', mutate)
  }
  sim.dispose()
}
