// Create an uncaptioned, silent player copy of a verified 12-second reel. No retiming or interpolation.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { digest, read } from './metrics.mjs'
const [folder, evidence, out, view] = process.argv.slice(2)
assert(['structure', 'desert'].includes(view))
const { clip } = read('shots')
const { frames, job, summary } = JSON.parse(readFileSync(join(evidence, 'film-' + view + '.json')))
assert.equal(job.view, view)
assert.equal(summary.ffv1MatchingRgbFrames, clip.count)
const names =
  view === 'structure'
    ? [['A', '']]
    : [
        ['B', '.look'],
        ['B-exposure', '.proof'],
        ['B-default', ''],
      ]
const info = []
const run = (tool, args) =>
  execFileSync(tool, ['-v', 'error', ...args], { timeout: 360000, maxBuffer: 1024 * 1024 })
const stem = join(folder, 'frames')
mkdirSync(out, { recursive: true })
for (const [name, suffix] of names) {
  const file = name + '.mp4'
  const target = join(out, file)
  const hashes = frames.map(({ data }, n) => {
    const expected = suffix === '' ? data.png : suffix === '.proof' ? data.proof.sha256 : data.proof.look
    assert.equal(
      digest(readFileSync(join(stem, String(n).padStart(4, '0') + suffix + '.png'))),
      expected,
    )
    return expected
  })
  const width = job.width + (job.width % 2),
    height = job.height + (job.height % 2)
  // 4:2:0 needs even dimensions. A black pixel at right/bottom preserves every original sample.
  run('ffmpeg', [
    '-nostdin',
    '-n',
    '-framerate',
    String(clip.fps),
    '-i',
    join(stem, '%04d' + suffix + '.png'),
    '-an',
    '-map_metadata',
    '-1',
    '-vf',
    'pad=' + width + ':' + height + ':0:0,scale=out_color_matrix=bt709:out_range=tv,format=yuv420p',
    '-c:v',
    'libx264',
    '-preset',
    'medium',
    '-threads',
    '4',
    '-crf',
    '15',
    '-colorspace',
    'bt709',
    '-color_primaries',
    'bt709',
    '-color_trc',
    'iec61966-2-1',
    '-movflags',
    '+faststart',
    target,
  ])
  const data = JSON.parse(
    run('ffprobe', [
      '-count_frames',
      '-show_entries',
      'stream=codec_type,codec_name,width,height,pix_fmt,r_frame_rate,nb_read_frames,duration:format=size',
      '-of',
      'json',
      target,
    ]),
  )
  const [s] = data.streams
  assert.equal(data.streams.length, 1)
  assert.equal(s.codec_name, 'h264')
  assert.equal(s.pix_fmt, 'yuv420p')
  assert.equal(s.r_frame_rate, clip.fps + '/1')
  assert.equal(+s.nb_read_frames, clip.count)
  assert.equal(+s.duration, clip.periodSeconds)
  assert.deepEqual([s.width, s.height], [width, height])
  run('ffmpeg', ['-nostdin', '-xerror', '-i', target, '-f', 'null', '-'])
  const record = {
    view,
    file,
    suffix,
    sourceSize: [job.width, job.height],
    images: digest(hashes.join('')),
    sha256: digest(readFileSync(target)),
    probe: data,
  }
  info.push(record)
  console.log(file, data.format.size, record.sha256)
}
writeFileSync(join(evidence, 'copies-' + view + '.json'), JSON.stringify(info, null, 2) + '\n')
