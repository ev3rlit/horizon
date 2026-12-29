// Pair browser display records with real compositor images, never with an
// unsynchronised host timestamp. Decode only for image comparisons.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { root, hash, shot } from './common.mjs'

const get = (file) => JSON.parse(readFileSync(file))
function decode(files) {
  const bytes = Buffer.concat(files.map((file) => readFileSync(file)))
  const frames = execFileSync(
    'ffmpeg',
    [
      '-v',
      'error',
      '-threads',
      '1',
      '-filter_threads',
      '1',
      '-f',
      'image2pipe',
      '-c:v',
      'mjpeg',
      '-i',
      'pipe:0',
      '-vf',
      'scale=480:270:flags=area',
      '-pix_fmt',
      'gray',
      '-f',
      'rawvideo',
      'pipe:1',
    ],
    { input: bytes, maxBuffer: 8 * 1024 * 1024 },
  )
  const size = 480 * 270
  assert.equal(frames.length, size * files.length)
  return files.map((_, i) => frames.subarray(i * size, (i + 1) * size))
}
function difference(a, b) {
  let sum = 0
  for (let i = 0; i < a.length; i++) sum += Math.abs(a[i] - b[i])
  return shot(sum / a.length)
}
const reference = new Map()
for (const tag of process.argv.slice(2)) {
  for (const api of ['webgpu', 'webgl2']) {
    for (let n = 1; n <= 6; n++) {
      const name = api + '-' + n
      const record = get(root + '/' + tag + '/' + name + '.json')
      const path = 'artifacts/live/04/' + tag + '/' + name + '/frames/'
      const arrivals = get(path + 'frames.json')
      const reversed = arrivals.filter((f, i) => i > 0 && f.time < arrivals[i - 1].time).length
      const frames = arrivals.toSorted((a, b) => a.time - b.time)
      assert.equal(await hash(path + 'frames.json'), record.movieHash)
      assert.equal(frames.length, record.film.count)
      assert(
        frames.every(
          (f, i) => f.width === 1920 && f.height === 1080 && (!i || frames[i - 1].time <= f.time),
        ),
      )
      const local = frames.map((frame) => frame.time * 1000 - record.clock.timeOrigin)
      // A display opportunity can precede the compositor's image by a refresh.
      // Preserve both observations, without adjusting a single latency sample.
      const first = record.rows.map((row, i) => {
        const start = local.findIndex((t) => t >= row.times.visible)
        const end = record.rows[i + 1]?.times.submitted ?? Infinity
        assert(start >= 0 && local[start] < end, name + ' ' + i + ' no frame before next submit')
        return start
      })
      const indexes = record.rows.map((row, i) => {
        const end = record.rows[i + 1]?.times.submitted ?? Infinity
        const last = local.findLastIndex((t) => t < end)
        assert(
          last >= first[i] && local[last] - row.times.visible >= 2000 / record.clock.hz,
          name + ' ' + i + ' lacks a second display opportunity',
        )
        return last
      })
      assert.equal(new Set(indexes).size, 35)
      const early = decode(first.map((i) => path + frames[i].file))
      const pics = decode(indexes.map((i) => path + frames[i].file))
      const firstDifference = early.map((frame, i) => difference(frame, pics[i]))
      const closerToPrevious = early.flatMap((frame, i) =>
        i && difference(frame, pics[i - 1]) < firstDifference[i] ? [i] : [],
      )
      const changes = pics.slice(1).map((b, i) => difference(pics[i], b))
      const verified = changes.filter((x) => x > 0).length
      assert.equal(verified, 34, 'Each step must visibly change the preceding frame')
      const prior = reference.get(name)
      if (!prior) reference.set(name, { pics, record })
      else
        assert.deepEqual(
          record.rows.map((r) => r.digest),
          prior.record.rows.map((r) => r.digest),
        )
      const compared = prior ? pics.map((p, i) => difference(p, prior.pics[i])) : undefined
      console.log(
        JSON.stringify({
          tag,
          name,
          reversed,
          first,
          firstDifference,
          closerToPrevious,
          indexes,
          verified,
          changes,
          compared,
        }),
      )
    }
  }
}
