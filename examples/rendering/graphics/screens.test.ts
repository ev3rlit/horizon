import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { gunzipSync } from 'node:zlib'
import { PNG } from 'pngjs'
import { digest } from './freeze'
import { select } from './masks'
import type { Result } from './series'
import { route } from './route'

const dir = new URL('../../../docs/features/graphics/v1/measurements/', import.meta.url)
function source(mode: string) {
  const raw = readFileSync(new URL('webgpu-720-' + mode + '.json.gz', dir))
  const capture: Result = JSON.parse(gunzipSync(raw).toString()).capture
  if (capture.data.kind !== 'capture') throw Error('Expected capture')
  return capture.data.pixels
}

test('both extreme reveal examples are complete display readbacks of the reported visits', () => {
  const sources = [source('native-baseline'), source('temporal-baseline'), source('temporal-surface')]
  const changes = select(720)
    .flatMap((frame, i) =>
      frame.reveals.map(([pixel], j) => {
        const [ref, a, b] = sources.map((rows) => rows[i].values.reveals[j])
        return { seq: frame.seq, pixel, change: Math.abs(b - ref) - Math.abs(a - ref) }
      }),
    )
    .sort((a, b) => a.change - b.change)
  const extremes = [changes[0], changes.at(-1)!]
  assert.deepEqual(
    extremes.map(({ seq, pixel }) => [seq, pixel % 1280, Math.floor(pixel / 1280)]),
    [
      [125, 661, 416],
      [131, 718, 447],
    ],
  )
  for (const { seq } of extremes) {
    for (const [i, name] of ['reference', 'before', 'after'].entries()) {
      const { data, width, height } = PNG.sync.read(
        readFileSync(new URL('frames/' + seq + '-' + name + '.png', dir)),
      )
      assert.deepEqual([width, height], [1280, 720])
      const rgb = Buffer.alloc(width * height * 3)
      for (let k = 0, j = 0; k < data.length; k += 4) {
        rgb[j++] = data[k]
        rgb[j++] = data[k + 1]
        rgb[j++] = data[k + 2]
        assert.equal(data[k + 3], 255)
      }
      assert.equal(digest(rgb), sources[i][seq - route.warm].digest)
    }
  }
})
