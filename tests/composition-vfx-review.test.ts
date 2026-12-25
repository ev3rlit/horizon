import assert from 'node:assert/strict'
import test from 'node:test'
import { stringify } from 'yaml'
import { seconds } from '../packages/engine/src/composition'
import { reviewer } from '../packages/engine/src/review'
import {
  vfx,
  vfxSequence,
  compileVfxSequence,
  sparks,
  lightFlash,
  shockwave,
  parallel,
  after,
  delay,
  emission,
  space,
  burstAt,
  replaceLayer,
} from '../packages/engine/src/vfx'

const design = vfx(
  'Pier',
  parallel(after('flash', sparks('spray', 7)), lightFlash()),
  after('spray', shockwave('mist')),
  replaceLayer(delay(seconds(0.01), after('flash', sparks('spray', 3)))),
)
const at = (time: number, seed = 25) =>
  burstAt(seconds(time), emission(space('Dock', 'm'), [1, 2, 3], [0, 0, 1], seed))
const take = vfxSequence(design, at(0.1), at(0.2), at(0.2, 77))
const tools = reviewer()
const json = (x: unknown) => ({ name: 'pier.json', format: 'json' as const, text: JSON.stringify(x) })

for (const format of ['json', 'yaml'] as const) {
  const file = {
    name: '⚓️.' + format,
    format,
    text:
      format === 'json'
        ? JSON.stringify(take)
        : '# 🌊 접안\r\n' + stringify(take).replaceAll('\n', '\r\n'),
  }
  test(
    format +
      ' · the edited execution order preserves the original draw order and navigates back to live parts',
    () => {
      const checked = tools.validate(file)
      if (!checked.ok) assert.fail(JSON.stringify(checked.error))
      assert.equal(checked.kind, 'vfxSequence')
      const fx = checked.vfx
      assert.ok(fx)
      assert.equal(fx.frame, undefined)
      assert.equal(fx.window, undefined)
      assert.deepEqual([fx.id, fx.capacity, fx.span, fx.duration, fx.peak], ['Pier', 5, 0.77, 0.97, 15])
      assert.deepEqual(fx.order, ['flash', 'spray', 'mist'])
      assert.deepEqual(
        fx.layers.map((l) => [l.id, l.start, l.end, l.after]),
        [
          ['spray', 0.1, 0.45, ['flash']],
          ['flash', 0, 0.09, []],
          ['mist', 0.45, 0.77, ['spray']],
        ],
      )
      assert.deepEqual(fx.layers[0].source.source, ['effect', 'parts', 2, 'layer', 'id'])
      assert.deepEqual(fx.bursts?.[1].source.source, ['bursts', 1, 'at'])
      for (const { id, source } of fx.layers)
        assert.equal(file.text.slice(source.start.offset, source.end.offset).replaceAll('"', ''), id)
      const span = fx.bursts![1].source
      assert.equal(file.text.slice(span.start.offset, span.end.offset), '0.2')
      assert.deepEqual(JSON.parse(JSON.stringify(fx)), fx)
    },
  )

  test(
    format +
      ' · opening and closing ticks, simultaneous bursts and silent gaps agree with the actual solver',
    () => {
      const plan = compileVfxSequence(take)
      for (const through of [
        0, 0.095, 0.1, 0.19, 0.199999, 0.2, 0.200001, 0.29, 0.3, 0.5, 0.55, 0.65, 0.87, 0.97, 2,
      ]) {
        const report = tools.preview({ ...file, through })
        if (!report.ok) assert.fail(JSON.stringify(report.error))
        const frames = plan.read(through)
        if (!frames.ok) assert.fail(frames.error.code)
        const actual = report.vfx?.frame
        const active = frames.value.flatMap(({ frame, index }) =>
          frame.layers.map(({ id, points, age, radius, opacity }) => ({
            id,
            burst: index,
            count: points.length,
            age,
            radius,
            opacity,
          })),
        )
        assert.deepEqual(actual, { particles: active.reduce((sum, l) => sum + l.count, 0), active })
        assert.deepEqual([report.time, report.outputs, report.recovered], [through, 0, 0])
        const starts = [100000, 200000, 200000]
        const stops = [
          0,
          ...starts.flatMap((start) => [0, 90000, 100000, 450000, 770000].map((t) => t + start)),
        ]
        const tick = Math.round(through * 1e6)
        const previousTick = Math.max(...stops.filter((t) => t < tick))
        const nextTick = Math.min(...stops.filter((t) => t > tick))
        assert.deepEqual(report.vfx?.window, {
          ...(Number.isFinite(previousTick) && { previousTick }),
          ...(Number.isFinite(nextTick) && { nextTick }),
        })
      }
    },
  )
}
test('a bare effect has a relative envelope with no synthetic burst, space or seed', () => {
  const result = tools.preview({ ...json(design), through: 0.1 })
  if (!result.ok) assert.fail(JSON.stringify(result.error))
  assert.equal(result.kind, 'vfx')
  assert.equal(result.vfx?.bursts, undefined)
  assert.deepEqual(result.vfx?.frame, {
    particles: 3,
    active: [{ id: 'spray', count: 3, age: 0, radius: 0.026, opacity: 1 }],
  })
  assert.deepEqual(result.vfx?.window, { previousTick: 90000, nextTick: 450000 })
  assert.deepEqual(result.vfx?.layers[0].source.source, ['parts', 2, 'layer', 'id'])
})
test('a recorded launch at 24h can be inspected until every layer expires', () => {
  const late = json(vfxSequence(design, at(86400)))
  const report = tools.preview({ ...late, through: 86400.45 })
  if (!report.ok) assert.fail(JSON.stringify(report.error))
  assert.deepEqual(
    report.vfx?.frame?.active.map((l) => l.id),
    ['mist'],
  )
  assert.deepEqual(report.vfx?.window, { previousTick: 86400100000, nextTick: 86400770000 })
  const ended = tools.preview({ ...late, through: 86400.77 })
  assert.ok(ended.ok)
  assert.deepEqual(ended.vfx?.frame, { particles: 0, active: [] })
})
test('a removed dependency and a bad direction report their own source tokens in both passes', () => {
  const bad = vfxSequence(vfx('Missing', after('gone', sparks())), at(0))
  const input = vfxSequence(
    design,
    at(0.1),
    burstAt(seconds(0.2), emission(space('Dock', 'm'), [1, 2, 3], [0, 0, 0], 13)),
  )
  for (const [doc, code, token] of [
    [bad, 'vfx.dependency', '"gone"'],
    [input, 'vfx.normal', '[0,0,0]'],
  ] as const) {
    const file = json(doc)
    for (const report of [tools.validate(file), tools.preview(file)]) {
      if (report.ok) assert.fail(code)
      assert.equal(report.error.code, code)
      const { start, end } = report.locations[0]
      assert.equal(file.text.slice(start.offset, end.offset), token)
    }
  }
})
