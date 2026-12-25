import test from 'node:test'
import assert from 'node:assert/strict'
import { read, call, literal, compileContexts } from '../packages/engine/src/context'
import {
  compileMetrics,
  bindMetricContext,
  gauge,
  counter,
  increment,
  setGauge,
  viewUnit,
} from '../packages/engine/src/metrics'

const plan = compileMetrics({
  version: 1,
  scope: 'player',
  clock: 'simulation',
  instruments: ['quest', 'mail', 'achievements'].map((x) => gauge(x)),
  views: ['quest', 'mail', 'achievements'].map((x) => ({ id: x, metric: x, op: 'sum' })),
})
const screens = compileContexts({
  version: 1,
  inputs: ['quest', 'mail', 'achievements'].map((id) => ({
    id,
    type: 'number',
    default: 0,
    min: 0,
    integer: true,
    scopes: ['player'],
  })),
  derived: [
    {
      id: 'menu.total',
      type: 'number',
      value: call('sum', call('sum', read('quest'), read('mail')), read('achievements')),
    },
  ],
})
const links = ['quest', 'mail', 'achievements'].map((key) => ({ key, view: key }))

test('one binding syncs the current result and commits only settled red-dot totals to three screens', () => {
  const s = plan.create('A'),
    live = screens.create()
  s.commit(0, [setGauge('quest', 3), setGauge('mail', 5), setGauge('achievements', 1)])
  const player = live.open({ id: 'A', kind: 'player' })
  const other = live.open({ id: 'B', kind: 'player' })
  const children = ['play', 'en', 'ja'].map((id) => live.open({ id, parent: player.id, kind: 'screen' }))
  const seen: unknown[] = []
  for (const child of children) child.subscribe('menu.total', (n) => seen.push([child.id, n]))
  const connection = bindMetricContext(s, player, links)
  assert.deepEqual(seen, [
    ['play', 9],
    ['en', 9],
    ['ja', 9],
  ])
  s.commit(1, [setGauge('quest', 2), setGauge('mail', 6)])
  assert.equal(live.stats().commits, 2)
  assert.equal(children[2].read('mail'), 6)
  assert.equal(other.read('menu.total'), 0)
  assert.equal(seen.length, 3)
  children[0].dispose()
  s.commit(2, [setGauge('quest', 1)])
  assert.deepEqual(seen.slice(3), [
    ['en', 8],
    ['ja', 8],
  ])
  assert.deepEqual(player.profile().values, {})
  assert.throws(() => children[1].apply([{ kind: 'set', key: 'quest', value: 9 }]), /scopeKind/)
  player.dispose()
  const replacement = live.open({ id: 'A', kind: 'player' })
  s.commit(3, [setGauge('mail', 0)])
  assert.equal(replacement.read('menu.total'), 0)
  assert.throws(() => connection.sync(), /metrics.disposed/)
  const newer = bindMetricContext(s, replacement, links)
  assert.equal(replacement.read('menu.total'), 2)
  s.dispose()
  assert.throws(() => newer.sync(), /metrics.disposed/)
  live.dispose()
})

test('a rejected batch leaves all screen inputs intact and a replacement can read current values', () => {
  const s = plan.create('A'),
    live = screens.create(),
    p = live.open({ id: 'A', kind: 'player' })
  const binding = bindMetricContext(s, p, links)
  const result = s.tryCommit(1, [setGauge('quest', 4), setGauge('mail', -1)])
  assert.ok(!result.ok && result.error.context.committed)
  assert.equal(s.read('quest'), 4)
  assert.equal(p.read('quest'), 0)
  s.commit(2, [setGauge('mail', 1)])
  assert.equal(p.read('menu.total'), 5)
  binding.dispose()
  binding.dispose()
  s.commit(3, [setGauge('quest', 7)])
  assert.equal(p.read('menu.total'), 5)
  live.dispose()
  s.dispose()
})

test('server tick, persistent inputs and mismatched units reject telemetry even at initial sync', () => {
  const live = compileContexts({
    version: 1,
    inputs: [
      { id: 'clock', type: 'number', default: 0, boundary: 'tick', authority: ['server'] },
      { id: 'setting', type: 'number', default: 0, persistence: 'profile' },
      { id: 'time', type: 'number', default: 0, unit: 's' },
      { id: 'ms', type: 'number', default: 0, unit: 'ms' },
    ],
  }).create({ authority: 'server' })
  const screen = live.open({ id: 'hud' })
  const source = compileMetrics({
    version: 1,
    scope: 'engine',
    clock: 'wall',
    instruments: [gauge('duration', { unit: 'ms' })],
    views: [{ id: 'cost', metric: 'duration', op: 'max' }],
  }).create('root')
  for (const key of ['clock', 'setting', 'time'])
    assert.throws(
      () => bindMetricContext(source, screen, [{ view: 'cost', key }]),
      /metrics.(presentation|type)/,
    )
  assert.throws(() => bindMetricContext(source, screen, [{ view: 'cost', key: 'ms' }]))
  assert.equal(live.stats().subscriptions, 0)
  const conn = bindMetricContext(source, screen, [{ view: 'cost', key: 'ms', empty: 0 }])
  source.commit(100, [setGauge('duration', 16)])
  assert.equal(screen.read('ms'), 16)
  assert.equal(screen.read('clock'), 0)
  conn.dispose()
  live.dispose()
  source.dispose()
})

test('derived readings compose the context language, propagate absence and gate division by zero', () => {
  const program = {
    version: 1,
    clock: 'simulation',
    scope: 'encounter',
    instruments: [counter('hits'), counter('critical')],
    views: [
      { id: 'all', metric: 'hits', op: 'sum' },
      { id: 'crits', metric: 'critical', op: 'sum' },
    ],
    derived: [
      { id: 'percent', value: call('times', read('ratio'), literal(100)) },
      { id: 'ratio', whenPositive: 'all', value: call('per', read('crits'), read('all')) },
    ],
    alerts: [{ id: 'hot', view: 'percent', when: 'above', threshold: 50 }],
  }
  const plan = compileMetrics(program)
  const s = plan.create('fight')
  assert.equal(s.read('percent'), null)
  s.commit(10, [increment('hits', {}, 4), increment('critical')])
  assert.equal(s.read('percent'), 25)
  s.commit(20, [increment('hits', {}, 4), increment('critical', {}, 4)])
  assert.equal(s.read('percent'), 62.5)
  assert.equal(s.lastEvent('hot')?.value, 62.5)
  assert.deepEqual(plan.restore(s.snapshot()).values, s.values)
  assert.throws(
    () => compileMetrics({ ...program, derived: [{ id: 'bad', value: read('bad') }] }),
    /cycle/,
  )
  assert.throws(
    () =>
      compileMetrics({ ...program, derived: [{ id: 'bad', whenPositive: 'bad', value: read('all') }] }),
    /cycle/,
  )
})
test('unit expressions reject mismatches and a failing derived evaluation aborts source writes', () => {
  const program = {
    version: 1,
    clock: 'simulation',
    scope: 'player',
    instruments: [counter('meters', { unit: 'm', retention: 3 })],
    views: [{ id: 'speed', metric: 'meters', op: 'rate', window: 2 }],
    derived: [{ id: 'distance', unit: 'm', value: call('times', read('speed'), literal(2, 's')) }],
  }
  const s = compileMetrics(program).create('A')
  assert.equal(viewUnit(s.ir, 'speed'), 'm/s')
  s.commit(1, [increment('meters', {}, 6)])
  assert.equal(s.read('distance'), 6)
  assert.throws(
    () => compileMetrics({ ...program, derived: [{ id: 'bad', unit: 's', value: read('speed') }] }),
    /unit/,
  )
  const result = compileMetrics({
    version: 1,
    clock: 'simulation',
    scope: 'world',
    instruments: [gauge('input')],
    views: [{ id: 'denominator', metric: 'input', op: 'max' }],
    derived: [{ id: 'inverse', value: call('per', literal(1), read('denominator')) }],
  }).create('data')
  assert.equal(result.read('inverse'), null)
  result.commit(1, [setGauge('input', 2)])
  assert.throws(() => result.commit(2, [setGauge('input', 0)]), /context.number/)
  assert.equal(result.read('inverse'), 0.5)
  assert.equal(result.series('input')[0].value, 2)
})
