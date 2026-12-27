import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { gzipSync } from 'node:zlib'
import { comparison, readFrame } from './rgb.mjs'

const mask = (seq) => ({ seq, edges: [[0]], reveals: [[0]], still: [0] })

test('RGB audit rejects an absent, truncated or modified frame even for an identical pair', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'graphics-rgb-'))
  t.after(() => rm(dir, { recursive: true }))
  const path = join(dir, '60.gz')
  const original = Buffer.from([16, 32, 99])
  const hash = createHash('sha256').update(original).digest('hex')
  await assert.rejects(readFrame(path, 3, hash), { code: 'ENOENT' })
  await writeFile(path, gzipSync(original.subarray(0, 2)))
  await assert.rejects(readFrame(path, 3, hash), /dimensions/)
  await writeFile(path, gzipSync(Buffer.from([16, 32, 98])))
  await assert.rejects(readFrame(path, 3, hash), /SHA-256/)
  await writeFile(path, gzipSync(original))
  assert.deepEqual(await readFrame(path, 3, hash), original)
})

test('RGB audit rejects sequence holes, region overflow and an incomplete pair', () => {
  const pixel = Buffer.alloc(3)
  assert.throws(() => comparison(1, 1).sample(mask(61), pixel, pixel), /sequence/)
  assert.throws(() => comparison(1, 1).sample({ ...mask(60), still: [1] }, pixel, pixel), /Mask/)
  assert.throws(() => comparison(1, 1).finish(), /Missing/)
})

test('two temporal derivatives retain sign at takeoff and include the return to exact equality', () => {
  const pair = comparison(1, 1)
  const black = Buffer.alloc(3)
  const green = Buffer.from([0, 255, 0])
  for (let seq = 60; seq < 300; seq++)
    pair.sample(mask(seq), seq === 119 ? green : black, seq === 120 ? green : black)
  const { same, first, result } = pair.finish()
  assert.equal(same, 238)
  assert.deepEqual(first, { seq: 119, x: 0, y: 0, channel: 'g', before: 255, after: 0 })
  assert.equal(result.travel.max, 510)
  assert.deepEqual(result.travel.worst, { seq: 120, x: 0, y: 0, channel: 'g' })
  assert.equal(result.travel.mean, (510 + 255) / 360)
  assert.equal(result.still.mean, 255 / 360)
  assert.equal(result.reveals.mean, 510 / 720)
  assert.equal(result.pass, false)
})

test('nearest-rank p99 includes the threshold at 99% and rejects one additional extreme', () => {
  for (const n of [18, 19]) {
    const pair = comparison(5, 1)
    for (let seq = 60; seq < 300; seq++) {
      const after = Buffer.alloc(15)
      if (seq === 60) after.fill(2)
      if (seq === 61) after.fill(2, 0, n - 15)
      pair.sample(mask(seq), Buffer.alloc(15), after)
    }
    const { result } = pair.finish()
    assert.equal(result.still.n, 1800)
    assert.equal(result.still.p99, n === 18 ? 0 : 2)
    assert.equal(result.pass, n === 18)
  }
})
