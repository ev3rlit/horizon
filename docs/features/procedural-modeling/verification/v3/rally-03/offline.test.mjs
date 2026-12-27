import assert from 'node:assert/strict'
import test from 'node:test'
import { crc32, deflateSync } from 'node:zlib'
import { decode, series } from './offline.mjs'

// Small deterministic 10x10 RGBA PNG, with alpha outside the metric.
function png(rgb) {
  function chunk(name, bytes) {
    const payload = Buffer.concat([Buffer.from(name), bytes])
    const size = Buffer.alloc(4),
      checksum = Buffer.alloc(4)
    size.writeUInt32BE(bytes.length)
    checksum.writeUInt32BE(crc32(payload))
    return Buffer.concat([size, payload, checksum])
  }
  const data = Buffer.alloc(410)
  for (let p = 0; p < 100; p++) {
    const start = 4 * p + Math.floor(p / 10) + 1
    rgb.copy(data, start, p * 3, p * 3 + 3)
    data[start + 3] = 129
  }
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', Buffer.from([0, 0, 0, 10, 0, 0, 0, 10, 8, 6, 0, 0, 0])),
    chunk('IDAT', deflateSync(data)),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

test('CPU PNG stream preserves RGB, pair ordering, first worst pixel and aggregate p99', async () => {
  const a = Buffer.alloc(300)
  a[0] = 255
  const b = Buffer.from(a)
  b[3 * 49 + 2] = 240
  const c = Buffer.from(b)
  c.fill(3, 3, 10)
  const frames = [a, b, c]
  const s = series(10)
  assert.equal(
    await decode(frames.map(png), 300, (i, previous, current) => {
      assert.deepEqual(current, frames[i])
      if (i > 0) s.pair([i - 1, i], previous, current)
    }),
    3,
  )
  assert.deepEqual(s.rows[0], {
    frames: [0, 1],
    samples: 300,
    mean: 0.8,
    p99: 0,
    max: 240,
    worst: [9, 4, 2],
  })
  assert.deepEqual(s.rows[1], {
    frames: [1, 2],
    samples: 300,
    mean: 0.07,
    p99: 3,
    max: 3,
    worst: [1, 0, 0],
  })
  assert.deepEqual(s.summary(), {
    pairs: 2,
    changedPairs: 2,
    changedChannels: 8,
    peakFrames: [0, 1],
    samples: 600,
    mean: 261 / 600,
    p99: 3,
    max: 240,
    worst: [9, 4, 2],
  })
  s.pair([2, 2], c, c)
  assert.equal(s.rows[2].max, 0)
  assert.equal(s.summary().changedPairs, 2)
  assert.throws(() => s.pair([0, 3], a, Buffer.alloc(300)), /Empty presentation/)
})
