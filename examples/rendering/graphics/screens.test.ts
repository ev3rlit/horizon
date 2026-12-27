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
function source(h: number, mode: string) {
  const raw = readFileSync(new URL('webgpu-' + h + '-' + mode + '.json.gz', dir))
  const capture: Result = JSON.parse(gunzipSync(raw).toString()).capture
  if (capture.data.kind !== 'capture') throw Error('Expected capture')
  return capture.data.pixels
}

function verify(h: 720 | 1080, expected: number[][]) {
  const paths =
    h === 720
      ? ['native-baseline', 'temporal-baseline', 'temporal-surface']
      : ['native-baseline', 'taa-baseline', 'taa-boundedTaa']
  const sources = paths.map((name) => source(h, name))
  const root = h === 720 ? 'frames/' : 'frames/taa/'
  const w = (h * 16) / 9
  const changes = select(h)
    .flatMap((frame, i) =>
      frame.reveals.map(([pixel], j) => {
        const [ref, a, b] = sources.map((rows) => rows[i].values.reveals[j])
        return { seq: frame.seq, pixel, change: Math.abs(b - ref) - Math.abs(a - ref) }
      }),
    )
    .sort((a, b) => a.change - b.change)
  const extremes = [changes[0], changes.at(-1)!]
  assert.deepEqual(
    extremes.map(({ seq, pixel }) => [seq, pixel % w, Math.floor(pixel / w)]),
    expected,
  )
  for (const { seq } of extremes) {
    for (const [i, name] of ['reference', 'before', 'after'].entries()) {
      const { data, width, height } = PNG.sync.read(
        readFileSync(new URL(root + seq + '-' + name + '.png', dir)),
      )
      assert.deepEqual([width, height], [w, h])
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
}

test('both extreme 720p reveal examples match complete display readbacks', () => {
  verify(720, [
    [125, 661, 416],
    [131, 718, 447],
  ])
})

test('both extreme 1080p TAA examples match the approved combined treatment', () => {
  verify(1080, [
    [124, 1000, 624],
    [195, 1065, 624],
  ])
})
