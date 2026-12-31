import assert from 'node:assert/strict'
import test from 'node:test'
import * as input from 'everlight-engine/input'
import type { Result } from 'everlight-engine/result'

function checked<T>(result: Result<T>) {
  assert.ok(result.ok, result.ok ? '' : JSON.stringify(result.error))
  return result.value
}

const doc = {
  kind: 'semanticInput',
  version: 1,
  actions: [{ id: 'Jump', type: 'boolean' }],
  contexts: [
    {
      id: 'Character',
      priority: 10,
      active: true,
      mappings: [{ id: 'jumpKey', from: 'keyboard.Space', to: 'Jump', trigger: { op: 'pressed' } }],
    },
  ],
}
const names = [
  'events.received',
  'events.processed',
  'events.dropped',
  'events.buffered',
  'queue.depth',
  'evaluation.duration',
  'mapping.evaluations',
  'context.active',
  'context.invalidations',
  'context.query.duration',
  'actions.triggered',
  'actions.canceled',
  'conflicts.resolved',
  'plan.cache.hits',
  'latency.source_to_action',
]

test('I25 · use the same session snapshot for local, Prometheus and OTLP without adding cumulative totals twice', () => {
  let now = 0
  const session = checked(
    input.open(checked(input.compile(doc)), {
      clock: () => (now += 0.125),
      player: 'PrivatePlayer',
      trace: true,
    }),
  )
  const before = checked(input.telemetry(session, { atUnixMs: 1000 }))
  assert.ok(before.missing.includes('input.latency.source_to_action'))
  assert.doesNotMatch(before.prometheus, /latency_source_to_action/)
  for (const [i, value] of [true, false, true].entries()) {
    checked(
      session.submit({
        sourceId: 'PrivateKeyboard',
        sourceEpoch: 1,
        sequence: i + 1,
        atUs: i * 1000,
        channel: 'keyboard.Space',
        value,
      }),
    )
  }
  const pending = checked(input.telemetry(session))
  assert.equal(pending.local['input.queue.depth'], 3)
  checked(session.advance(3000))
  const first = checked(input.telemetry(session, { atUnixMs: 899900 }))
  const second = checked(input.telemetry(session, { atUnixMs: 899900 }))
  assert.deepEqual(first, second)
  assert.equal(first.throughUs, 3000)
  assert.equal(first.local['input.actions.triggered'], 2)
  assert.equal(first.local['input.queue.depth'], 0)
  assert.equal(first.local['input.events.received'], 3)
  assert.ok(first.local['input.latency.samples'] > 0)
  assert.ok(first.local['input.latency.source_to_action'] > 0)
  assert.deepEqual(first.missing, [])
  const metrics = first.otlp.resourceMetrics[0]!.scopeMetrics[0]!.metrics
  for (const suffix of names) {
    const id = 'input.' + suffix
    const metric = metrics.find((m) => m.name === id)!
    const data = 'sum' in metric ? metric.sum : metric.gauge
    assert.equal(data.dataPoints[0]!.timeUnixNano, '899900000000')
    assert.equal(data.dataPoints[0]!.asDouble, first.local[id])
    assert.equal(first.local[id], session.metrics()[id])
    const gauge = ['queue.depth', 'context.active'].includes(suffix)
    const millis = metric.unit === 'ms'
    const name = id.replaceAll('.', '_') + (millis ? '_seconds' : '') + (gauge ? '' : '_total')
    assert.ok(first.prometheus.includes('# TYPE ' + name + ' ' + (gauge ? 'gauge' : 'counter') + '\n'))
    assert.ok(first.prometheus.includes(name + ' ' + first.local[id] / (millis ? 1000 : 1) + '\n'))
  }
  assert.doesNotMatch(JSON.stringify(first), /PrivatePlayer|PrivateKeyboard|keyboard.Space/)
  const trace = checked(input.telemetry(session, { includeTrace: true })).trace
  assert.ok(trace?.some((item) => item.phase === 'triggered'))
  assert.equal('trace' in first, false)
  session.close()
})
test('I25 · unknown keys and absent values are not emitted, errors have no raw content', () => {
  const session = {
    throughUs: 0,
    metrics: () => ({
      'input.events.received': 1,
      'input.context.active': 0,
      'input.unsupported.secret': 3,
      'input.latency.samples': 2,
      'input.latency.source_to_action': 2.75,
    }),
    trace: () => {
      throw Error('private input')
    },
  }
  const report = checked(input.telemetry(session, { atUnixMs: 1000 }))
  assert.equal(report.missing.length, 12)
  assert.equal(report.local['input.latency.source_to_action'], 2.75)
  assert.ok(report.prometheus.includes('input_latency_source_to_action_seconds_total 0.00275'))
  assert.doesNotMatch(JSON.stringify(report), /secret|private|input_events_dropped/)
  const error = input.telemetry({ ...session, metrics: () => ({ 'input.events.received': NaN }) })
  assert.ok(!error.ok)
  assert.equal(error.error.code, 'input.telemetry')
  assert.ok(!input.telemetry(session, { atUnixMs: -1 }).ok)
})
