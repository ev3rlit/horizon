import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { pipeline } from 'node:stream/promises'
import { join } from 'node:path'
import { writeFile } from 'node:fs/promises'
import { measureRGB } from '../../../tests/pixels.mjs'

// Intercept only the two surveys' six input maps. Both the DEM and the
// render target retain their native resolution. Verify decoded image sizes
// in the browser, including cache hits.
export async function prepareStudy(page, mode) {
  if (mode === 'low')
    await page.route(/\/assets\/virtual\/coast[^/]+\.jpg(?:\?.*)?$/, async (route) => {
      if (route.request().resourceType() !== 'image') return route.continue()
      const response = await route.fetch()
      assert.ok(response.ok())
      const body = execFileSync(
        'ffmpeg',
        [
          '-v',
          'error',
          '-i',
          'pipe:0',
          '-vf',
          'scale=512:512:flags=area',
          '-frames:v',
          '1',
          '-c:v',
          'png',
          '-f',
          'image2pipe',
          'pipe:1',
        ],
        { input: await response.body(), maxBuffer: 2 ** 21 },
      )
      await route.fulfill({ status: 200, body, contentType: 'image/png' })
    })
  await page.addInitScript(() => {
    window.loadedMaps = []
    const proto = HTMLImageElement.prototype
    const source = Object.getOwnPropertyDescriptor(proto, 'src')
    Object.defineProperty(proto, 'src', {
      ...source,
      set(value) {
        this.addEventListener(
          'load',
          () => {
            const url = new URL(this.src).pathname
            if (url.startsWith('/assets/'))
              window.loadedMaps.push([url, this.naturalWidth, this.naturalHeight])
          },
          { once: true },
        )
        source.set.call(this, value)
      },
    })
  })
}

const reference = new Map()
// One browser page at a time. The movie is sampled from the engine at
// fixed times, not from a screen recording. Leave time measurements to
// the independent runs that never read back a frame while timing it.
export async function recordRail(page, mode, out) {
  const file = join(out, mode + '.mp4')
  const encoder = spawn(
    'ffmpeg',
    [
      '-v',
      'error',
      '-y',
      '-f',
      'image2pipe',
      '-framerate',
      '24',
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
    for (let i = 0; i < 720; i++) {
      const sample = i % 24 === 0 || i === 719
      const { image, pose, triangles, missing, failed, bytes } = await page.evaluate(async (i) => {
        const { canvas, engine, gpu } = window.study
        const frame = engine.frameAt(i)
        engine.draw(frame)
        const image = canvas.toDataURL('image/png').split(',')[1]
        await gpu.submitted()
        const { scans, failed } = gpu.virtualGeometry
        const sum = (key) => scans.reduce((s, r) => s + r[key], 0)
        return {
          image,
          pose: frame.pose,
          triangles: sum('triangles'),
          missing: sum('missing'),
          failed,
          bytes: sum('uploaded'),
        }
      }, i)
      assert.equal(failed, 0)
      assert.ok(triangles > 0)
      const png = Buffer.from(image, 'base64')
      const row = { i, pose, triangles, missing, bytes }
      if (sample) {
        if (mode === 'full') reference.set(i, { png, pose })
        else {
          const ref = reference.get(i)
          assert.deepEqual(ref.pose, pose)
          row.diff = measureRGB(ref.png, png)
          assert.ok(row.diff.sigma > 12)
          reference.delete(i)
        }
        if ([0, 144, 240, 360, 528, 719].includes(i))
          await writeFile(join(out, mode + '-' + i + '.png'), png)
      }
      if (i % 120 === 0) console.log(mode, 'frame', i, 'of 720')
      rows.push(row)
      yield png
    }
  }
  const [[code]] = await Promise.all([once(encoder, 'close'), pipeline(frames(), encoder.stdin)])
  assert.equal(code, 0)
  const probe = JSON.parse(
    execFileSync('ffprobe', [
      '-v',
      'error',
      '-count_frames',
      '-select_streams',
      'v:0',
      '-show_entries',
      'stream=nb_read_frames,r_frame_rate,duration,width,height',
      '-of',
      'json',
      file,
    ]),
  )
  const stream = probe.streams[0]
  assert.equal(Number(stream.nb_read_frames), 720)
  assert.equal(stream.r_frame_rate, '24/1')
  assert.equal(Number(stream.duration), 30)
  assert.deepEqual([stream.width, stream.height], Object.values(page.viewportSize()))
  return rows
}
