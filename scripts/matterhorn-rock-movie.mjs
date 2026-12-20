import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { join } from 'node:path'
import { pipeline } from 'node:stream/promises'

// One video track keeps the two camera views on the same frame during seeks.
// The HUD is generated from the telemetry saved alongside the original renders.
export async function compareMovie(page, dir, full, adaptive) {
  const output = join(dir, 'compare.mp4')
  const total = full[0].triangles
  assert.ok(full.every((f) => f.triangles === total))
  const target = full[0].pose.target
  const readings = adaptive.map(({ pose, triangles, missing }) => ({
    distance: Math.hypot(...pose.eye.map((n, i) => n - target[i])),
    triangles,
    missing,
  }))
  await page.evaluate(
    ({ total, readings }) => {
      const panel = document.createElement('canvas')
      panel.width = 1920
      panel.height = 144
      const ctx = panel.getContext('2d', { alpha: false })
      const ink = '#f5f9fa',
        muted = '#b2caca',
        accent = '#9ff3d0'
      const label = (text, x, y, size, color = ink, align = 'left') => {
        ctx.font = '600 ' + size + 'px system-ui, "Apple SD Gothic Neo", sans-serif'
        ctx.textAlign = align
        ctx.fillStyle = color
        ctx.fillText(text, x, y)
      }
      const max = Math.max(...readings.map((s) => s.triangles))
      const x = (i) => 258 + (1335 * i) / (readings.length - 1)
      const y = (i) => 129 - (49 * readings[i].triangles) / max
      const graph = (i, color) => {
        ctx.strokeStyle = color
        ctx.lineWidth = 3
        ctx.beginPath()
        for (let j = 0; j <= i; j++) ctx.lineTo(x(j), y(j))
        ctx.stroke()
      }
      window.caption = (i) => {
        const { distance, triangles, missing } = readings[i]
        ctx.fillStyle = '#0d181d'
        ctx.fillRect(0, 0, panel.width, panel.height)
        label('최상세 고정', 40, 50, 30, muted)
        label(total.toLocaleString('ko-KR') + '면', 220, 50, 36)
        const d = distance < 1 ? Math.round(100 * distance) + 'cm' : distance.toFixed(2) + 'm'
        label((i / 24).toFixed(2) + '초    ·    암반까지 ' + d, 960, 50, 30, ink, 'center')
        label('가상화', 1880 - 470, 50, 30, accent)
        label(triangles.toLocaleString('ko-KR') + '면', 1730, 50, 36, ink, 'right')
        label('−' + (100 - (100 * triangles) / total).toFixed(1) + '%', 1880, 50, 30, accent, 'right')
        label('가상화 삼각형 수', 40, 114, 25, muted)
        label(
          '상세 페이지 대기   ' + missing + '개',
          1880,
          114,
          25,
          missing ? '#ffcf91' : muted,
          'right',
        )
        graph(readings.length - 1, '#49656a')
        graph(i, accent)
        ctx.fillStyle = ink
        ctx.fillRect(x(i) - 1, 76, 2, 57)
        ctx.beginPath()
        ctx.arc(x(i), y(i), 6, 0, 2 * Math.PI)
        ctx.fill()
        return panel.toDataURL('image/png').split(',')[1]
      }
    },
    { total, readings },
  )
  const video = spawn(
    'ffmpeg',
    [
      '-v',
      'error',
      '-y',
      '-i',
      join(dir, 'full.mp4'),
      '-i',
      join(dir, 'virtual.mp4'),
      '-f',
      'image2pipe',
      '-framerate',
      '24',
      '-vcodec',
      'png',
      '-i',
      'pipe:0',
      '-filter_complex',
      [
        '[0:v]scale=960:540:flags=lanczos[l]',
        '[1:v]scale=960:540:flags=lanczos[r]',
        '[l][r]hstack=shortest=1[pair]',
        '[2:v]scale=out_color_matrix=bt709:out_range=tv,format=yuv420p[hud]',
        '[pair][hud]vstack=shortest=1[out]',
      ].join(';'),
      '-map',
      '[out]',
      '-an',
      '-colorspace',
      'bt709',
      '-color_primaries',
      'bt709',
      '-color_trc',
      'bt709',
      '-c:v',
      'libx264',
      '-crf',
      '19',
      '-preset',
      'medium',
      '-pix_fmt',
      'yuv420p',
      '-movflags',
      '+faststart',
      output,
    ],
    { stdio: ['pipe', 'ignore', 'inherit'] },
  )
  async function* captions() {
    for (let i = 0; i < readings.length; i++)
      yield Buffer.from(await page.evaluate((n) => window.caption(n), i), 'base64')
  }
  const [[status]] = await Promise.all([once(video, 'close'), pipeline(captions(), video.stdin)])
  assert.equal(status, 0)
  const stream = JSON.parse(
    execFileSync('ffprobe', [
      '-v',
      'error',
      '-count_frames',
      '-show_entries',
      'stream=nb_read_frames,width,height,r_frame_rate,duration',
      '-of',
      'json',
      output,
    ]),
  ).streams[0]
  assert.equal(Number(stream.nb_read_frames), 720)
  assert.equal(Number(stream.duration), 30)
  assert.equal(stream.r_frame_rate, '24/1')
  assert.deepEqual([stream.width, stream.height], [1920, 684])
  execFileSync('ffmpeg', [
    '-v',
    'error',
    '-y',
    '-ss',
    '11',
    '-i',
    output,
    '-frames:v',
    '1',
    '-q:v',
    '2',
    join(dir, 'poster.jpg'),
  ])
}
