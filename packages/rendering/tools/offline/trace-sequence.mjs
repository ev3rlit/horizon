// One child owns one guarded GPU slice. Only a verified forward checkpoint may
// schedule another slice. Device failures, timeouts and lock refusals stop the run.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  sequence,
  hasFrame,
  exportVideo,
} from '../../../../examples/rendering/spatial-scan/gpu-export.mjs'
import { read } from './metrics.mjs'

export async function produce(
  dir,
  shot,
  api,
  { first = 0, end = 288, slices = 1 } = {},
  capture = submit,
) {
  assert(['structure', 'desert'].includes(shot) && ['webgl2', 'webgpu'].includes(api))
  assert(
    [first, end, slices].every(Number.isSafeInteger) &&
      first >= 0 &&
      end > first &&
      end <= 288 &&
      slices > 0,
  )
  const [width, height] = read('shots').views[shot === 'structure' ? 0 : 1].size
  const options = { shot, api, width, height, spp: 256 }
  const { missing, bytesAvailable } = await sequence(dir, options)
  const todo = missing.filter((n) => n >= first && n < end)
  assert(
    bytesAvailable > width * height * 55 * todo.length + 2 ** 30,
    'Insufficient disk space for requested range',
  )
  let used = 0
  for (const frame of todo) {
    let prefix
    const request = { ...options, frame }
    while (!(await hasFrame(dir, request))) {
      if (used === slices) return { complete: false, frame, used, prefix }
      used++
      const record = capture(dir, request)
      if (record?.paused) {
        assert(
          record.spp === 256 &&
            record.key &&
            (!prefix || record.key === prefix.key) &&
            record.committedPaths > record.reusedPaths &&
            record.committedPaths <= width * height * 256 &&
            (!prefix || record.reusedPaths === prefix.committedPaths),
          'No forward progress on the same film',
        )
        prefix = record
      } else assert(await hasFrame(dir, request), 'The capture returned no committed frame')
    }
  }
  if (first === 0 && end === 288) return { complete: true, used, video: await exportVideo(dir, options) }
  return { complete: true, used, range: [first, end] }
}
function submit(dir, { api, shot, width, height, spp, frame }) {
  execFileSync(
    process.execPath,
    [
      '--import',
      'tsx',
      fileURLToPath(new URL('./trace.mjs', import.meta.url)),
      dir,
      api,
      shot,
      'export',
      'original',
      String(spp),
      String(frame),
      '1',
    ],
    { stdio: 'inherit' },
  )
  const file = [api, shot, 'export', width, height, spp, frame, 1, 'all', 1306, 'json'].join('.')
  const report = JSON.parse(readFileSync(join(dir, file)))
  assert(!report.failure && report.errors.length === 0)
  return report.checkpoint
}
if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const [dir, shot, api = 'webgpu', slices = '1', first = '0', end = '288'] = process.argv.slice(2)
  console.log(
    JSON.stringify(await produce(dir, shot, api, { slices: +slices, first: +first, end: +end })),
  )
}
