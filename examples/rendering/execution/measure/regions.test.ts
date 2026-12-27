import assert from 'node:assert/strict'
import test from 'node:test'
import { boundary, neighborhoods, regions, settingChange, type RegionTape } from './regions'

const size = { width: 320, height: 180 }
const image = () => new Int16Array(size.width * size.height * 4)
const offset = (x: number, y: number) => (y * size.width + x) * 4

test('Each native output samples the two fixed 3x3 neighborhoods by source pixel centre', () => {
  for (const [width, height, centres] of [
    [
      160,
      90,
      [
        [56, 74],
        [131, 70],
      ],
    ],
    [
      320,
      180,
      [
        [113, 148],
        [263, 140],
      ],
    ],
    [
      1280,
      720,
      [
        [454, 594],
        [1054, 562],
      ],
    ],
    [
      1920,
      1080,
      [
        [681, 891],
        [1581, 843],
      ],
    ],
  ] as const) {
    const points = neighborhoods({ width, height })
    assert.deepEqual(
      points.map((p) => p.center),
      centres,
    )
    for (const [i, point] of points.entries()) {
      const [x, y] = centres[i]
      assert.deepEqual(
        point.pixels,
        [y - 1, y, y + 1].flatMap((j) => [x - 1, x, x + 1].map((k) => j * width + k)),
      )
    }
  }
})

test('Only one parameter can change from a native 60 Hz whole-frame reference', () => {
  const reference = { ...size, views: 1, hz: 60, parts: 1 }
  assert.equal(settingChange(reference, { ...reference, hz: 30 }), 'hz')
  assert.equal(settingChange(reference, { ...reference, parts: 4 }), 'parts')
  assert.equal(settingChange(reference, { ...reference, probeSize: 64 }), 'probeSize')
  assert.throws(() => settingChange(reference, reference))
  assert.throws(() => settingChange(reference, { ...reference, hz: 30, probeSize: 64 }))
  assert.throws(() => settingChange(reference, { ...reference, hz: 8, parts: 4 }))
  assert.throws(() => settingChange(reference, { ...reference, hz: 30, width: 1280 }))
  assert.throws(() => settingChange(reference, { ...reference, hz: 30, views: 2 }))
})

test('The visible boundary spans exactly two pixels per side and never wraps rows', () => {
  const visible = new Set<number>()
  for (let y = 0; y < 4; y++) for (let x = 0; x < 5; x++) visible.add(x + y * 10)
  assert.deepEqual(
    boundary({ width: 10, height: 4 }, visible),
    Array.from({ length: 4 }, (_, y) => [3, 4, 5, 6].map((x) => y * 10 + x)).flat(),
  )
})

function tape(shown = true, firstRevision = 10): RegionTape {
  return {
    ...size,
    key: { run: 'a', session: 'mock', generation: 1 },
    frames: [0, 1].map((seq) => ({
      seq,
      through: seq * 16667,
      targets: {
        wheel: null,
        shore: null,
        rock: {
          id: 'stone 12',
          firstRevision,
          projection: [
            [14, 15, 0.2, shown],
            [15, 15, 0.3, false],
          ],
        },
      },
    })),
  }
}

test('A projected target is sampled on the frozen band even when the candidate hides it', () => {
  const measure = regions(size, 0, tape(), tape(false, 11))
  const before = image(),
    after = image()
  before[offset(14, 15)] = 7
  before[offset(263, 140)] = -255
  before[offset(263, 140) + 3] = 255
  after[offset(263, 140)] = 255
  after[offset(16, 15) + 2] = 45
  after[offset(17, 15) + 2] = 50
  measure.frame(0, 0, before)
  measure.frame(1, 16667, after, before)
  const report = measure.summary()
  assert.deepEqual(report.absent, ['shore', 'wheel'])
  assert.deepEqual(
    report.missing.map((m) => m.reason),
    ['revision', 'visibility', 'revision', 'visibility'],
  )
  assert.equal(report.missing[1].pixels, 1)
  assert.equal(report.groups.rock.still!.max, 7)
  assert.deepEqual(report.groups.rock.motion!.peak, { frame: 1, x: 16, y: 15, channel: 2, error: 45 })
  const patch = report.groups['263,140']
  assert.equal(patch.still!.n, 27)
  assert.equal(patch.all!.n, 54)
  assert.equal(patch.still!.changed, 1)
  assert.equal(report.timeline.find((row) => row.id === '263,140')!.rgb![12], -255)
  assert.equal(patch.motion!.p99, 510)
  assert.deepEqual(patch.all!.first, { frame: 0, x: 263, y: 140, channel: 0, error: 255 })
})

test('Missing, invalid and all-occluded masks do not validate a visible target', () => {
  const absent = regions(size, 0)
  absent.frame(0, 0, image())
  assert.deepEqual(
    absent.summary().missing.map((m) => m.role),
    ['shore', 'rock'],
  )
  const valid = regions(size, 0, tape(), tape())
  valid.frame(0, 0, image())
  assert.deepEqual(valid.summary().missing, [])
  const empty = regions(size, 0, tape(false), tape(false))
  empty.frame(0, 0, image())
  assert.equal(empty.summary().missing[0].reason, 'empty')
  assert.throws(() => regions(size, 0, tape(), tape()).frame(0, 1, image()))
  assert.throws(() => regions(size, 0, tape(), { ...tape(), width: 640 }))
  const invalid = structuredClone(tape())
  invalid.frames[0].targets.rock!.projection = [[14, 15, NaN, true]]
  assert.throws(() => regions(size, 0, tape(), invalid).frame(0, 0, image()))
})
