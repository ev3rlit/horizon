import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { deflateRawSync, inflateRawSync } from 'node:zlib'
import type { Frame } from './day'
import type { RegionTape } from './regions'
import type { readMasks } from './yard-masks'

const codec = 'yard-depth-f32le-v1'
const hash = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex')
const stamp = ({
  seq,
  through,
  tick,
  revision,
  position,
  direction,
  drift,
  sky,
  age,
  published,
  outputSize,
  renderSize,
}: Frame) => ({
  seq,
  through,
  tick,
  revision,
  position,
  direction,
  drift,
  sky,
  age,
  published,
  outputSize,
  renderSize,
})

export function packMask(row: Awaited<ReturnType<typeof readMasks>>, capture: Frame) {
  assert.deepEqual(stamp(row.data), stamp(capture), 'Diagnostic replay diverged from the captured input')
  const bytes = Buffer.from(row.bytes, 'base64')
  const [w, h] = capture.outputSize
  assert.equal(bytes.length, w * h * 4)
  return {
    ...stamp(capture),
    shore: row.shore,
    rock: row.rock,
    sha256: hash(bytes),
    packed: deflateRawSync(bytes, { level: 1 }).toString('base64'),
  }
}

export function maskTape(
  key: RegionTape['key'],
  width: number,
  height: number,
  frames: ReturnType<typeof packMask>[],
) {
  return { key, width, height, codec, frames }
}

// Expand one frame at a time. Keep the original explicit projection format for older evidence.
export function readTape(raw: string, capture: Frame[]): RegionTape {
  const parsed = JSON.parse(raw)
  if (!Object.hasOwn(parsed, 'codec')) return parsed
  const { key, width, height, frames }: ReturnType<typeof maskTape> = parsed
  assert.equal(parsed.codec, codec)
  assert.equal(frames.length, capture.length)
  assert.deepEqual([width, height], capture[0].outputSize)
  const first = (role: 'rock' | 'shore') => frames.find((row) => row[role] > 0)?.revision ?? null
  const rock = first('rock'),
    shore = first('shore')
  return {
    key,
    width,
    height,
    frames: frames.map((row, i) => {
      const { packed, sha256, rock: stones, shore: bed, ...input } = row
      assert.deepEqual(input, stamp(capture[i]))
      return {
        seq: row.seq,
        through: row.through,
        get targets() {
          const bytes = inflateRawSync(Buffer.from(packed, 'base64'), {
            maxOutputLength: width * height * 4,
          })
          assert.equal(bytes.length, width * height * 4)
          assert.equal(hash(bytes), sha256)
          function* points(sign: number, expected: number) {
            let count = 0
            for (let p = 0; p < width * height; p++) {
              const d = sign * bytes.readFloatLE(4 * p)
              assert(Number.isFinite(d) && Math.abs(d) <= 1)
              if (d > 0) {
                count++
                yield [p % width, Math.floor(p / width), d, true] as const
              }
            }
            assert.equal(count, expected)
          }
          return {
            wheel: null,
            shore: {
              id: 'geometry.draw/ground:environment.wetness>=0.7',
              firstRevision: shore,
              projection: points(1, bed),
            },
            rock: { id: 'geometry.draw/stone', firstRevision: rock, projection: points(-1, stones) },
          }
        },
      }
    }),
  }
}
