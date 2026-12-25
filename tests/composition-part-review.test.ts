import assert from 'node:assert/strict'
import test from 'node:test'
import { declarationWriter } from '../packages/engine/src/authoring'
import { frequency, type Result } from '../packages/engine/src/composition'
import { audioMeter, peak, verticalBody, floorAt, withFloor } from '../packages/engine/src/domains'
import { languageTools } from '../packages/engine/src/language'
import { reviewer, type DeclarationText } from '../packages/engine/src/review'
import { cadence } from '../packages/engine/src/signals'
import { quantity, per, accelerationRange, range } from '../packages/engine/src/units'
import { reviewSource } from '../works/review'

const studio = reviewer()
const language = languageTools()
const audio = cadence('recording', frequency(2))
const physics = cadence('physics', frequency(60))
const meter = audioMeter('Music', audio, peak())
const shape = {
  height: quantity('m', 100),
  gravity: per(quantity('N', 12), quantity('kg', 3)),
  accepts: accelerationRange(0, 20),
}
const rock = verticalBody('Stone', physics, shape)
function value<T>(r: Result<T>) {
  if (!r.ok) assert.fail(JSON.stringify(r.error))
  return r.value
}

for (const format of ['yaml', 'json'] as const) {
  const write = (source: unknown): DeclarationText => ({
    name: '원문.' + format,
    format,
    text: value(declarationWriter(format)(source)),
  })
  test(
    format +
      ' · source review links standalone features without playback and previews only requested state',
    () => {
      const m = write(meter),
        b = write(rock)
      for (const [file, kind, part] of [
        [m, 'meter', { id: 'Music', clock: audio, analysis: peak() }],
        [b, 'verticalBody', { id: 'Stone', clock: physics }],
      ] as const) {
        const linked = studio.validate(file)
        assert.deepEqual(linked, { ok: true, kind, entities: 1, rules: 1, part })
        assert.deepEqual(language.diagnostics(file), [])
        assert.deepEqual(reviewSource({ ...file, through: 1 }), studio.preview({ ...file, through: 1 }))
      }
      const empty = studio.preview({ ...m, through: 1 })
      if (!empty.ok) assert.fail(JSON.stringify(empty.error))
      assert.deepEqual(empty.part?.values, [{ target: 'Music.amplitude', unit: 'normalized', value: 0 }])
      for (const through of [0, 0.5, 2]) {
        const report = studio.preview({ ...b, through })
        if (!report.ok) assert.fail(JSON.stringify(report.error))
        assert.equal(report.time, through)
        assert.deepEqual(
          report.part?.values?.map(({ target, unit }) => [target, unit]),
          [
            ['Stone.height', 'm'],
            ['Stone.velocity', 'm/s'],
            ['Stone.gravity', 'm/s2'],
          ],
        )
        const [height, velocity, gravity] = report.part!.values!.map((x) => x.value)
        assert.ok(Math.abs(height - (100 - 2 * through * through)) < 1e-9)
        assert.ok(Math.abs(velocity + 4 * through) < 1e-9)
        assert.equal(gravity, 4)
      }
    },
  )
  test(
    format +
      ' · unit and analysis completion, scheduler checks and physical expressions point to the original operands',
    () => {
      const m = write(meter),
        b = write(rock)
      const suggest = (file: DeclarationText, token: string) =>
        value(language.complete(file, file.text.indexOf('"' + token + '"') + 1)).map((v) => v.label)
      assert.deepEqual(suggest(m, 'peak').sort(), ['peak', 'rms'])
      assert.ok(suggest(b, 'kg').includes('m/s2'))
      const broken = write({ ...rock, gravity: per(quantity('N', 12), quantity('kg', 0)) })
      const badClock = write({ ...meter, clock: cadence('fast', frequency(1001)) })
      for (const [doc, code, path] of [
        [broken, 'math.divideByZero', ['gravity', 'right']],
        [badClock, 'schedule.frequency', ['clock', 'trigger', 'count']],
      ] as const) {
        const review = studio.preview({ ...doc, through: 1 })
        if (review.ok) assert.fail(code)
        assert.deepEqual(review.locations, language.diagnostics(doc))
        assert.equal(review.error.code, code)
        assert.deepEqual(review.locations[0].source, path)
      }
    },
  )
  test(
    format + ' · a floor reports support and speed in the same preview that finds invalid elevations',
    () => {
      const floor = floorAt(quantity('m', 98), range('m', -200, 200), 'land')
      const body = withFloor(rock, floor)
      const doc = write(body)
      const report = studio.preview({ ...doc, through: 1.5 })
      if (!report.ok) assert.fail(JSON.stringify(report.error))
      assert.equal(report.outputs, 1)
      assert.deepEqual(report.part?.values?.slice(-2), [
        { target: 'Stone.floor', value: 98, unit: 'm' },
        { target: 'Stone.grounded', value: 1, unit: 'normalized' },
      ])
      const invalid = write({ ...body, floor: { ...floor, height: quantity('s', 1) } })
      const result = studio.preview({ ...invalid, through: 1.5 })
      if (result.ok) assert.fail()
      assert.equal(result.error.code, 'unit.mismatch')
      assert.deepEqual(result.locations[0].source, ['floor', 'height'])
      assert.deepEqual(result.locations, language.diagnostics(invalid))
      const high = write(withFloor(rock, floorAt(quantity('m', 101), range('m', -200, 200))))
      const rejected = studio.validate(high)
      if (rejected.ok) assert.fail()
      assert.equal(rejected.error.code, 'motion.penetration')
      assert.deepEqual(rejected.locations[0].source, ['height'])
      assert.deepEqual(rejected.locations, language.diagnostics(high))
    },
  )
  test(
    format +
      ' · generated integration overflow points at the affected motion field only during playback',
    () => {
      const extreme = write(
        verticalBody('Stone', cadence('physics', frequency(1)), {
          ...shape,
          height: quantity('m', Number.MAX_VALUE),
          velocity: quantity('m/s', Number.MAX_VALUE),
        }),
      )
      assert.equal(studio.validate(extreme).ok, true)
      const report = studio.preview({ ...extreme, through: 1 })
      if (report.ok) assert.fail('motion overflow')
      assert.equal(report.error.code, 'math.nonFinite')
      assert.deepEqual(report.locations[0].source, ['height'])
      assert.equal(report.locations[0].match, 'generated')
    },
  )
}
