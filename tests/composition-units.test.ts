import test from 'node:test'
import assert from 'node:assert/strict'
import { parse, stringify } from 'yaml'
import { seconds, duration, pipe, flatMap, type Result } from '../packages/engine/src/composition'
import { meters, grid } from '../packages/engine/src/streaming'
import * as units from '../packages/engine/src/units'
import {
  quantity,
  celsius,
  kelvin,
  temperatureDelta,
  range,
  normalized,
  accelerationRange,
  distance,
  elapsed,
  convert,
  per,
  times,
  sum,
  difference,
  remap,
  measureResult,
  measureSchema,
  type Quantity,
  type Measure,
  type Unit,
} from '../packages/engine/src/units'

function value<T>(r: Result<T>) {
  if (!r.ok) assert.fail(JSON.stringify(r.error))
  return r.value
}
function failure(input: unknown, code: string, path: (string | number)[]) {
  const r = measureResult(input)
  if (r.ok) assert.fail('expected ' + code)
  assert.equal(r.error.code, code, JSON.stringify(r.error))
  assert.deepEqual(r.error.path, path)
  assert.deepEqual(JSON.parse(JSON.stringify(r.error)), r.error)
  return r.error
}
const speed = per(distance(meters(100)), elapsed(seconds(5)))
test('a second distance moment has squared units and photometry keeps its quantity', () => {
  const length = units.quantity('m', 65)
  const second: Measure<'m^2'> = units.times(length, length)
  assert.deepEqual(value(units.measureResult(second)), units.quantity('m^2', 4225))
  assert.deepEqual(value(units.measureResult(units.per(second, length))), length)
  for (const unit of ['lx', 'cd/m^2'] as const) {
    const signal = units.times(units.quantity(unit, 40), units.quantity('ratio', 0.25))
    assert.deepEqual(
      value(units.measureResult(JSON.parse(JSON.stringify(signal)))),
      units.quantity(unit, 10),
    )
  }
  const lux = units.quantity('lx', 1)
  const luminance = units.quantity('cd/m^2', 1)
  if (false) {
    // @ts-expect-error Luminance and illuminance need directional integration.
    units.convert(luminance, 'lx')
    // @ts-expect-error Length and second moment are different quantities.
    units.sum(length, second)
  }
  failure({ ...units.sum(lux, lux), right: luminance }, 'unit.mismatch', ['right'])
})
test('100 metres over five seconds is 20 m/s in TS, JSON and YAML. Existing time and distance expressions keep their units', () => {
  const typed: Result<Quantity<'m/s'>> = measureResult(speed)
  assert.deepEqual(value(typed), quantity('m/s', 20))
  const velocity = per(distance(meters(100)), elapsed(duration('2s', '3s')))
  assert.deepEqual(speed, velocity)
  for (const data of [speed, JSON.parse(JSON.stringify(speed)), parse(stringify(speed))]) {
    assert.deepEqual(measureSchema.parse(data), speed)
    assert.deepEqual(value(measureResult(data)), quantity('m/s', 20))
    assert.ok(Object.isFrozen(value(measureResult(data))))
  }
  const length = times(speed, elapsed(seconds(4)))
  const cell = grid(meters(value(measureResult(length)).value))
  assert.equal(cell.size, 80)
  assert.equal(value(measureResult(convert(speed, 'km/h'))).value, 72)
  assert.equal(
    value(
      pipe(
        typed,
        flatMap((v) => measureResult(convert(v, 'km/h'))),
      ),
    ).value,
    72,
  )
  assert.equal(
    value(measureResult(difference(quantity('m', 10), convert(quantity('cm', 70), 'm')))).value,
    9.3,
  )
  if (false) {
    // @ts-expect-error Times and distances cannot be added.
    sum(distance(meters(100)), elapsed(seconds(5)))
    // @ts-expect-error Mixed units require an explicit conversion even within one dimension.
    sum(quantity('m', 4), quantity('cm', 5))
    // @ts-expect-error No conversion between acceleration and velocity.
    convert(speed, 'm/s2')
    // @ts-expect-error Only a duration can be lifted via elapsed.
    elapsed(meters(1))
    // @ts-expect-error Time divided by acceleration is not a defined relation.
    per(elapsed(seconds(3)), quantity('m/s2', 2))
    // @ts-expect-error A speed does not represent a duration.
    const wrong: Measure<'s'> = speed
    void wrong
    // @ts-expect-error Only normalized values enter this remapping.
    remap(speed, normalized(), accelerationRange(2, 20))
    // @ts-expect-error Force times distance is outside this unit vocabulary.
    times(quantity('N', 10), quantity('m', 12))
  }
})
test('SI relations and explicit scales compose, including signed quantities and dimensionless ratios', () => {
  assert.deepEqual(value(measureResult(quantity('s', -0))), quantity('s', 0))
  assert.deepEqual(
    value(measureResult(times(quantity('m', 0), quantity('ratio', -2)))),
    quantity('m', 0),
  )
  const force = quantity('N', 12),
    mass = convert(quantity('g', 3000), 'kg')
  const acceleration: Measure<'m/s2'> = per(force, mass)
  const t = elapsed(seconds(2))
  const velocity: Measure<'m/s'> = times(t, acceleration)
  const position: Measure<'m'> = times(velocity, t)
  assert.deepEqual(value(measureResult(position)), quantity('m', 16))
  assert.deepEqual(value(measureResult(per(force, acceleration))), quantity('kg', 3))
  assert.deepEqual(value(measureResult(times(mass, acceleration))), force)
  assert.deepEqual(value(measureResult(times(acceleration, mass))), force)
  assert.deepEqual(value(measureResult(per(velocity, t))), quantity('m/s2', 4))
  assert.deepEqual(value(measureResult(per(position, velocity))), quantity('s', 2))
  assert.deepEqual(
    value(measureResult(per(quantity('m', 1), quantity('m', 4)))),
    quantity('ratio', 0.25),
  )
  assert.deepEqual(value(measureResult(times(quantity('ratio', 0.5), position))), quantity('m', 8))
  assert.deepEqual(value(measureResult(times(quantity('Hz', 60), t))), quantity('ratio', 120))
  assert.deepEqual(value(measureResult(convert(quantity('ms', 1500), 's'))), quantity('s', 1.5))
  assert.deepEqual(value(measureResult(convert(quantity('deg', 180), 'rad'))), quantity('rad', Math.PI))
  assert.deepEqual(value(measureResult(sum(quantity('m', -2), quantity('m', 3)))), quantity('m', 1))
})
test('Linear mappings declare their accepted range and their result semantics and retain exact endpoints', () => {
  const from = (x: number) => remap(quantity('normalized', x), range(0, 1), accelerationRange(2, 20))
  for (const x of [0, 0.125, 0.5, 0.625, 1]) {
    const measured: Quantity<'m/s2'> = value(measureResult(from(x)))
    assert.deepEqual(measured, quantity('m/s2', 2 + 18 * x))
  }
  const slow = remap(quantity('m/s', 2), range('m/s', 0, 8), normalized())
  assert.deepEqual(
    value(measureResult(remap(slow, normalized(), accelerationRange(2, 20)))),
    quantity('m/s2', 6.5),
  )
  const exact = remap(quantity('m', 3), range('m', -2, 3), range('s', -0.1, 0.2))
  assert.equal(value(measureResult(exact)).value, 0.2)
})
test('Hand-authored mismatches, unsupported dimensions and overflows are data at the offending member', () => {
  failure({ kind: 'sum', left: quantity('m', 10), right: quantity('s', 5) }, 'unit.mismatch', ['right'])
  failure({ kind: 'difference', left: quantity('m', 10), right: quantity('cm', 5) }, 'unit.mismatch', [
    'right',
  ])
  failure({ kind: 'convert', source: speed, to: 's' }, 'unit.conversion', ['to'])
  failure({ kind: 'per', left: quantity('m', 4), right: quantity('kg', 10) }, 'unit.operation', [
    'right',
  ])
  failure({ kind: 'times', left: quantity('s', 4), right: quantity('m', 10) }, 'unit.operation', [
    'right',
  ])
  failure(per(distance(meters(1)), elapsed(seconds(0))), 'math.divideByZero', ['right'])
  failure(sum(quantity('m', Number.MAX_VALUE), quantity('m', Number.MAX_VALUE)), 'math.nonFinite', [])
  failure(convert(quantity('km', Number.MAX_VALUE), 'm'), 'math.nonFinite', [])
  failure(remap(quantity('m', 4), range('m', 0, 3), normalized()), 'unit.outOfRange', ['source'])
  failure(remap(quantity('m', 4), range('m', 3, 3), normalized()), 'unit.range', ['from', 'max'])
  failure(remap(quantity('m', 4), range('m', 2, 5), range(0, 3)), 'unit.normalized', ['to', 'max'])
  failure(quantity('normalized', 1.001), 'unit.normalized', ['value'])
  failure({ kind: 'convert', source: quantity('cm', 4), to: 'unknown' }, 'schema.invalid', ['to'])
  const nested = times(velocity(), elapsed(seconds(2)))
  function velocity() {
    return per(distance(meters(5)), elapsed(seconds(0)))
  }
  failure(nested, 'math.divideByZero', ['left', 'right'])
  let reads = 0
  failure(
    {
      kind: 'quantity',
      unit: 'm',
      get value() {
        reads++
        return 1
      },
    },
    'declaration.value',
    ['value'],
  )
  assert.equal(reads, 0)
  const cycle: Record<string, unknown> = { kind: 'convert', to: 'm' }
  cycle.source = cycle
  failure(cycle, 'declaration.cycle', ['source'])
})
test('Scale conversion round-trips across families and never silently relabels a different quantity', () => {
  const cases: [Unit, Unit, number][] = [
    ['m', 'cm', 100],
    ['km', 'm', 1000],
    ['s', 'ms', 1000],
    ['kg', 'g', 1000],
    ['m/s', 'km/h', 3.6],
    ['deg', 'rad', Math.PI / 180],
  ]
  for (const [first, second, scale] of cases)
    for (let i = -80; i <= 80; i++) {
      const n = (i * 17) / 13
      const q = value(measureResult({ kind: 'convert', source: quantity(first, n), to: second }))
      assert.ok(Math.abs(q.value - n * scale) < 1e-9)
      const back = value(measureResult({ kind: 'convert', source: q, to: first }))
      assert.ok(Math.abs(back.value - n) < 1e-10)
    }
})

test('Temperature readings are points. Only changes compose additively, without a zero-point shift', () => {
  const cold = celsius(-12)
  const rise = difference(celsius(8), cold)
  const inferred: Measure<'deltaK'> = rise
  const warm: Measure<'degC'> = sum(cold, inferred)
  const same: Measure<'K'> = sum(rise, convert(cold, 'K'))
  const data = parse(stringify(warm))
  assert.deepEqual(value(measureResult(rise)), temperatureDelta(20))
  assert.deepEqual(value(measureResult(data)), celsius(8))
  assert.deepEqual(value(measureResult(same)), kelvin(281.15))
  assert.deepEqual(value(measureResult(difference(kelvin(0), kelvin(1)))), temperatureDelta(-1))
  const cooling = times(temperatureDelta(-6), quantity('ratio', 0.5))
  assert.deepEqual(value(measureResult(difference(kelvin(0), cooling))), kelvin(3))
  assert.deepEqual(
    value(measureResult(sum(temperatureDelta(-2), temperatureDelta(3)))),
    temperatureDelta(1),
  )
  assert.deepEqual(value(measureResult(convert(celsius(-273.15), 'K'))), kelvin(0))
  assert.deepEqual(value(measureResult(convert(kelvin(0), 'degC'))), celsius(-273.15))
  assert.deepEqual(value(measureResult(convert(celsius(20), 'degC'))), celsius(20))
  if (false) {
    // @ts-expect-error A temperature cannot be added to another reading.
    sum(celsius(1), celsius(2))
    // @ts-expect-error Choose the unit for both readings explicitly.
    difference(kelvin(1), celsius(2))
    // @ts-expect-error A change cannot be implicitly relabelled as an absolute reading.
    convert(temperatureDelta(1), 'K')
    // @ts-expect-error Scale an interval, not a Celsius point.
    times(celsius(12), quantity('ratio', 2))
  }
})
test('Temperature expressions and ranges fail at the member crossing the physical lower bound', () => {
  failure(kelvin(-Number.MIN_VALUE), 'unit.absoluteZero', ['value'])
  failure(convert(celsius(-273.16), 'K'), 'unit.absoluteZero', ['source', 'value'])
  failure(difference(kelvin(2), temperatureDelta(3)), 'unit.absoluteZero', [])
  failure(remap(celsius(0), range('degC', -274, 50), normalized()), 'unit.absoluteZero', ['from', 'min'])
  failure({ kind: 'sum', left: kelvin(100), right: kelvin(200) }, 'unit.operation', ['right'])
  failure({ kind: 'sum', left: celsius(0), right: celsius(20) }, 'unit.operation', ['right'])
  failure({ kind: 'sum', left: celsius(0), right: kelvin(20) }, 'unit.operation', ['right'])
  assert.equal(
    failure({ kind: 'sum', left: celsius(23), right: quantity('s', 1) }, 'unit.mismatch', ['right'])
      .context.expected,
    'deltaK',
  )
  failure({ kind: 'difference', left: celsius(0), right: kelvin(20) }, 'unit.mismatch', ['right'])
  failure({ kind: 'difference', left: temperatureDelta(12), right: celsius(2) }, 'unit.operation', [
    'right',
  ])
  failure({ kind: 'per', left: celsius(20), right: celsius(10) }, 'unit.operation', ['right'])
  failure({ kind: 'convert', source: kelvin(0), to: 'deltaK' }, 'unit.conversion', ['to'])
})
test('Both directions agree with integer hundredths of a degree across freezing and absolute zero', () => {
  for (let k = 0; k < 80000; k += 37) {
    const c = (k - 27315) / 100
    const converted = value(measureResult(convert(celsius(c), 'K')))
    const back = value(measureResult(convert(kelvin(k / 100), 'degC')))
    assert.ok(Math.abs(converted.value - k / 100) < 2e-13)
    assert.ok(Math.abs(back.value - c) < 2e-13)
  }
})

test('Speed thresholds preserve the decimal 3.6 conversion in each direction, including subnormal and large values', () => {
  for (const [speed, kph] of [
    [0, 0],
    [1, 3.6],
    [3, 10.8],
    [6, 21.6],
    [7, 25.2],
    [-3, -10.8],
    [20, 72],
  ]) {
    assert.equal(value(measureResult(convert(quantity('km/h', kph), 'm/s'))).value, speed)
    assert.equal(value(measureResult(convert(quantity('m/s', speed), 'km/h'))).value, kph)
  }
  for (const n of [Number.MIN_VALUE, Number.MAX_VALUE, -Number.MAX_VALUE]) {
    assert.equal(value(measureResult(convert(quantity('km/h', n), 'm/s'))).value, n / 3.6)
  }
})
