import test from 'node:test'
import assert from 'node:assert/strict'
import { bands, checkFiles, differences, skySlots } from './verify-pixels-v3.mjs'
import { checkLight } from './verify-cycles-v3.mjs'

test('Missing PNGs cannot be hidden by a duplicate or a file from another frame', () => {
  const files = Array.from({ length: 31 }, (_, i) => i + '.png')
  checkFiles(files.toReversed())
  assert.throws(() => checkFiles(files.toSpliced(17, 1)), /PNG sequence/)
  assert.throws(() => checkFiles(files.with(17, '18.png')), /PNG sequence/)
  assert.throws(() => checkFiles(files.with(17, '31.png')), /PNG sequence/)
})

test('Two layers on both sides of each silhouette include no artificial image border', () => {
  const line = [1, 1, 1, 1, -1, -1, -1, -1]
  assert.deepEqual([...bands([...line, ...line], 8)], [0, 0, 3, 3, 3, 3, 0, 0, 0, 0, 3, 3, 3, 3, 0, 0])
  assert.deepEqual([...bands([0, 0, 0, -1, -1, -1], 6)], [0, 2, 2, 2, 2, 0])
})

test('Signed moving residuals are measured across the last still frame, ignoring alpha', () => {
  const width = 160,
    height = 90
  const target = width * 45 + 42
  const ids = new Int8Array(width * height)
  ids[target] = 1
  ids[target + 1] = -1
  const rgba = Buffer.alloc(width * height * 4, 128)
  const a = { ids, rgba },
    b = { ids, rgba: Buffer.from(rgba) }
  const diff = differences(width, height)
  b.rgba[target * 4 + 3] = 0
  b.rgba[target * 4 + 1] = 0
  diff.sample(6, a, b)
  b.rgba[target * 4 + 1] = 255
  diff.sample(7, a, b)
  const {
    metrics: { still, motion, all },
    regions,
  } = diff.summary()
  assert.equal(still.max, 128)
  assert.equal(all.changed, 2)
  assert.equal(motion.changed, 1)
  assert.equal(motion.p99, 0)
  assert.deepEqual(motion.peak, { frame: 7, x: 42, y: 45, channel: 1, error: 255 })
  assert.equal(regions.groups.rock.motion.max, 255)
  assert.equal(regions.groups.shore.motion.max, 255)
  assert.throws(() => diff.sample(8, a, { ids: new Int8Array(ids.length), rgba }), /lost reference/)
})

test('A 31 frame replay has separate publication, first input and delay for each schedule', () => {
  for (const [rate, parts, n, age, lag] of [
    [8, 4, 4, 13, 7],
    [60, 1, 19, 1, 0],
    [30, 1, 16, 1, 1],
  ]) {
    const slots = skySlots(rate, parts)
    assert.equal(slots.filter((s, i) => s.done === i).length, n)
    assert.equal(Math.max(...slots.map((s, i) => i - s.source)), age)
    assert.equal(slots.findIndex((s) => s.source >= 15) - 15, lag)
  }
})

test('Correct aggregate completion counts cannot hide an environment using a stale cloud', () => {
  const row = {
    seq: 18,
    decisions: [{}, {}, {}, { tick: 1 }],
    reads: ['atmosphere.sky', 'cloud.dome'].map((producer) => ({
      reader: 'lighting.environment',
      producer,
      revision: 6,
      valid: true,
    })),
  }
  checkLight(row)
  const stale = structuredClone(row)
  stale.reads[1].revision = 5
  assert.throws(() => checkLight(stale), /mixed producer revision cloud.dome/)
  checkLight(row)
})
