// CPU-only tests. Never create a browser or a real ledger reservation.
import assert from 'node:assert/strict'
import { mkdtempDisposableSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { PNG } from 'pngjs'
import { difference, intervals, measure, verifyCaptures } from './measurement.js'
import type { Sequence } from './page.js'
import { base } from './parts.js'

test('Missing quality evidence stops before reservation, including a complete quick-only report', async () => {
  const root = mkdtempDisposableSync(join(tmpdir(), 'rally-blocked-'))
  try {
    const prepare = (complete: boolean) =>
      writeFileSync(join(root.path, 'prepare.json'), JSON.stringify({ build: 'test', complete }))
    prepare(false)
    await assert.rejects(measure(root.path, 'test'), /Incomplete quality/)
    prepare(true)
    mkdirSync(join(root.path, 'webgl2'))
    writeFileSync(
      join(root.path, 'webgl2', 'report.json'),
      JSON.stringify({
        build: 'test',
        api: 'webgl2',
        stage: 'complete',
        adapter: 'example',
        width: 1600,
        height: 900,
        frames: [{ name: 'front', shot: 'Bfront' }],
      }),
    )
    await assert.rejects(measure(root.path, 'test'), /Missing scheduled/)
    prepare(false)
    assert.throws(() => verifyCaptures(root.path, 'test'), /Missing scheduled/)
    assert.deepEqual(readdirSync(root.path).sort(), ['prepare.json', 'webgl2'])
  } finally {
    root.remove()
  }
})
test('Display intervals include the boundary before frame zero and reject dropped frames', () => {
  const sequence: Sequence = {
    warmup: 120,
    timestamps: Array.from({ length: 601 }, (_, i) => i * 16 + 42),
    frames: Array.from({ length: 600 }, (_, i) => ({
      state: { ...base, revision: i + 122 },
      before: i * 16 + 42,
      elapsed: 13,
      level: i >= 300 && i < 500 ? 1 : 0,
      frame: i + 122,
      revision: i + 122,
      created: 0,
      geometryBytes: 0,
      wing: undefined,
    })),
  }
  const expected = sequence.frames.map((f) => f.level)
  assert.deepEqual(intervals(sequence, expected), Array(600).fill(16))
  const changed = [...expected]
  changed[5] = 1
  assert.throws(() => intervals(sequence, changed), /level/)
  sequence.timestamps[13] = sequence.timestamps[12]
  assert.throws(() => intervals(sequence, expected), /interval/)
  sequence.timestamps.pop()
  assert.throws(() => intervals(sequence, expected))
})
test('Full and automatic RGB differences preserve a single changed channel and its location', () => {
  const a = new PNG({ width: 10, height: 10 }),
    b = new PNG({ width: 10, height: 10 })
  assert.throws(() => difference(a, b), /Empty/)
  a.data[0] = b.data[0] = 255
  b.data[4 * 49 + 2] = 240
  assert.deepEqual(difference(a, b), { samples: 300, mean: 0.8, p99: 0, max: 240, worst: [9, 4, 2] })
})
