import { spawn, execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { pipeline } from 'node:stream/promises'
import { join } from 'node:path'
import { writeFile } from 'node:fs/promises'
import assert from 'node:assert/strict'

// Render the rail at the project clock rate. The reduced-stride proof is
// for spotting occlusion errors during iteration. Keep real-time timings
// separate: a movie includes the PNG transfer, encoder and file IO.
export async function coastFilm(page, out, mode, stride) {
  const file = join(out, mode + '.mp4')
  const encoder = spawn(
    'ffmpeg',
    [
      '-loglevel',
      'error',
      '-y',
      '-f',
      'image2pipe',
      '-framerate',
      '24/' + stride,
      '-vcodec',
      'png',
      '-i',
      'pipe:0',
      '-an',
      '-vf',
      'scale=out_color_matrix=bt709:out_range=tv',
      '-colorspace',
      'bt709',
      '-color_primaries',
      'bt709',
      '-color_trc',
      'bt709',
      '-c:v',
      'libx264',
      '-crf',
      '16',
      '-preset',
      'fast',
      '-pix_fmt',
      'yuv420p',
      '-movflags',
      '+faststart',
      file,
    ],
    { stdio: ['pipe', 'ignore', 'inherit'] },
  )
  const rows = []
  async function* frames() {
    for (let i = 0; i < 720; i += stride) {
      const { image, ...info } = await page.evaluate(async (i) => {
        const { gpu, engine, canvas } = window.coast
        const frame = engine.frameAt(i)
        engine.draw(frame)
        const image = canvas.toDataURL().split(',')[1]
        await gpu.submitted()
        const { visible, triangles, faces, missing, failed, pending, shingle, resident } = gpu.coastStats
        return {
          image,
          i,
          pose: frame.pose,
          visible,
          triangles,
          faces,
          missing,
          failed,
          pending,
          shingle,
          resident,
        }
      }, i)
      assert.equal(info.failed, 0)
      const png = Buffer.from(image, 'base64')
      if (i % 72 === 0 || i + stride >= 720) await writeFile(join(out, mode + '-' + i + '.png'), png)
      if (i % 120 === 0) console.log(mode, 'frame', i, 'of 720')
      rows.push(info)
      yield png
    }
  }
  const [[code]] = await Promise.all([once(encoder, 'close'), pipeline(frames(), encoder.stdin)])
  assert.equal(code, 0)
  const probe = JSON.parse(
    execFileSync(
      'ffprobe',
      [
        '-v',
        'error',
        '-count_frames',
        '-select_streams',
        'v:0',
        '-show_entries',
        'stream=codec_name,duration,width,height,nb_read_frames,r_frame_rate',
        '-of',
        'json',
        file,
      ],
      { encoding: 'utf8' },
    ),
  ).streams[0]
  assert.equal(Number(probe.nb_read_frames), 720 / stride)
  assert.equal(Number(probe.duration), 30)
  return { probe, rows }
}
