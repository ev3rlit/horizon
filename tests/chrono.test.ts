import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import {
  calendar,
  clock,
  compileClock,
  difference,
  format,
  inZone,
  instant,
  rate,
  resolveTime,
  roundTo,
  shift,
  span,
  truncateTo,
  Duration,
  Hour,
  TimeOnly,
} from '../packages/engine/src/chrono'
import {
  at,
  boost,
  compileGame,
  component,
  duration,
  entity,
  game,
  ref,
  hours,
  microseconds,
  milliseconds,
  minutes,
  seconds,
  when,
} from '../packages/engine/src/composition'

test('Durations add exactly before crossing the microsecond simulation boundary', () => {
  assert.equal(duration('1m30s', '-500ms', milliseconds(0.5)), seconds(89.5005))
  assert.equal(duration(Hour), hours(1))
  assert.equal(duration('100ns', '0.9us'), microseconds(1))
  assert.equal(duration(minutes(2), '-1m'), 60)
  assert.equal(span('1h', '-1ns').Nanoseconds(), 3599999999999n)
  assert.throws(() => duration('1ns'), /microseconds/)
  assert.throws(() => duration('25h'))
  assert.throws(() => duration('-1ms'))
  assert.throws(() => duration('1d'))
  assert.throws(() => span(new Duration(1n), '9223372036854775807ns'))
})

test('Calendar days and elapsed hours diverge across DST. Decorations preserve order and input.', () => {
  const noon = instant('2025-03-08T17:00:00Z', inZone('America/New_York'))
  const tomorrow = instant(noon, calendar({ days: 1 }))
  assert.equal(format(noon), '2025-03-08T12:00:00-05:00')
  assert.equal(format(tomorrow), '2025-03-09T12:00:00-04:00')
  assert.equal(difference(tomorrow, noon).Hours(), 23)
  assert.equal(format(instant(noon, shift(hours(24))), TimeOnly), '13:00:00')
  assert.equal(
    format(instant('2025-03-08T17:00:00Z', calendar({ days: 1 }), inZone('America/New_York')), TimeOnly),
    '13:00:00',
  )
  const end = instant('2024-02-29T23:59:59.999999999Z')
  assert.equal(format(instant(end, roundTo('1s'))), '2024-03-01T00:00:00Z')
  assert.equal(format(instant(end, truncateTo('1ms'))), '2024-02-29T23:59:59.999Z')
  assert.ok(Object.isFrozen(noon.steps[0]))
})

test('A serialized rational clock schedules effects with no dependence on host time or seek order', () => {
  const dawn = instant('2026-12-19T08:00:00+09:00', inZone('Asia/Seoul'))
  const spec = clock(dawn, rate('1h'))
  const sky = compileClock(JSON.parse(JSON.stringify(spec)))
  const target = instant(dawn, shift('2h30m'))
  const hit = sky.elapsedAt(target)
  assert.equal(hit, 2.5)
  assert.equal(sky.timeAt(hit).Format(TimeOnly), '10:30:00')
  assert.equal(sky.timeAt(seconds(0)).UnixNano(), resolveTime(dawn).UnixNano())
  const run = compileGame(
    game(entity('Sky', component('glow', 0), when(at(hit), boost('glow', 1, duration('300ms'))))),
  ).create()
  run.advanceTo(2.499999)
  assert.equal(run.read(ref('Sky', 'glow')), 0)
  run.advanceTo(hit)
  assert.equal(run.read(ref('Sky', 'glow')), 1)
  run.advanceTo(2.8)
  assert.equal(run.read(ref('Sky', 'glow')), 0)
  const slow = compileClock(clock(dawn, rate('1s', '3s')))
  assert.equal(slow.elapsedAt(instant(dawn, shift('1001ns'))), microseconds(4))
  assert.equal(slow.timeAt(seconds(3)).Sub(resolveTime(dawn)).Nanoseconds(), 1000000000n)
  assert.deepEqual(sky.ir, spec)
})

test('Clock compilation rejects ambiguous zones, invalid dates, nonpositive rates and unreachable times', () => {
  const origin = instant('2026-01-01T00:00:00Z')
  assert.throws(() => instant('2026-01-01T00:00:00'))
  assert.throws(() => instant(origin, inZone('Local')))
  assert.throws(() => compileClock(clock(instant(origin, inZone('Atlantis/Ocean')))))
  assert.throws(() => compileClock(clock(instant('2026-02-29T00:00:00Z'))))
  assert.throws(() => rate('0s'))
  assert.throws(() => rate('1h', '-1s'))
  assert.throws(() => compileClock({ ...clock(origin), rate: { game: 'bad', elapsed: '1s' } }))
  const sky = compileClock(clock(origin))
  assert.throws(() => sky.elapsedAt(instant(origin, shift('-1ns'))))
  assert.throws(() => sky.elapsedAt(instant(origin, shift('24h1ns'))))
  const tooFast = compileClock(clock(origin, rate('2562047h', '1ns')))
  assert.throws(() => tooFast.timeAt(microseconds(1)), RangeError)
  assert.throws(() => tooFast.elapsedAt(instant(origin, shift('1ns'))), RangeError)
})

test('A calendar clock can cross a 400-year Gregorian cycle without narrowing the instant to a Duration', () => {
  const epoch = instant('2000-01-01T00:00:00.000000123Z', inZone('Asia/Seoul'))
  const cycle = instant(epoch, calendar({ years: 400 }))
  const history = compileClock(clock(epoch, rate('8765h49m12s')))
  const elapsed = history.elapsedAt(cycle)
  assert.equal(elapsed, seconds(400))
  const end = history.timeAt(elapsed)
  assert.equal(end.UnixNano(), resolveTime(cycle).UnixNano())
  assert.equal(end.Format('2006-01-02 15:04:05.000000000 MST'), '2400-01-01 09:00:00.000000123 KST')
  assert.equal(history.timeAt(seconds(0)).UnixNano(), resolveTime(epoch).UnixNano())
  assert.equal(difference(cycle, epoch).Nanoseconds(), (1n << 63n) - 1n)
})

test('Inspector maps RFC3339 and Go duration inputs to the same replay state', () => {
  function inspect(at: string) {
    return JSON.parse(
      execFileSync(
        process.execPath,
        [
          '--import',
          'tsx',
          'scripts/inspect-game.ts',
          'works/expedition.compose.yaml',
          '--replay=works/expedition.replay.json',
          '--clock=works/expedition.clock.yaml',
          '--at=' + at,
        ],
        { encoding: 'utf8' },
      ),
    )
  }
  const result = inspect('2026-12-19T01:30:00Z')
  assert.equal(result.time, '2026-12-19T10:30:00+09:00')
  assert.deepEqual(inspect('2s500ms'), result)
})
