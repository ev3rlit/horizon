import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { join } from 'node:path'
import { writeFile } from 'node:fs/promises'
import { onDevice } from './browser.mjs'
import { bundle, output } from './build.mjs'

const route = Number(process.argv[2] ?? 3)
const compare = process.argv[3] === '--without-far'
if (process.argv[3] && (!compare || route !== 8)) throw Error('The far grass comparison uses route 8')
const name = compare
  ? 'grassland-local'
  : { 3: 'copperbend', 5: 'meadow', 6: 'reeds', 7: 'grove', 8: 'grassland' }[route]
if (!name) throw Error('Expected camera 3, 5, 6, 7 or 8')
const prefix = route === 3 ? 'flight' : name
/** Render exact simulation timestamps. This is a silent review copy and is
 * deliberately excluded from the live timing measurements. */
await onDevice(async (browser) => {
  const url = await bundle()
  const width = 1920,
    height = 1080,
    fps = 30,
    seconds = 15
  const page = await browser.newPage({ viewport: { width, height } })
  const errors = []
  page.on('pageerror', (e) => errors.push(String(e)))
  page.on('console', (event) => {
    if (event.type() === 'error') errors.push(event.text().slice(0, 256))
  })
  await page.goto(
    url + '?h=1080&api=webgpu&view=' + route + '&inspect=1' + (compare ? '&farGrass=0' : ''),
  )
  await page.waitForFunction(() => window.copperbend?.state)
  const encoder = spawn(
    'ffmpeg',
    [
      '-nostdin',
      '-loglevel',
      'error',
      '-y',
      '-f',
      'image2pipe',
      '-framerate',
      String(fps),
      '-vcodec',
      'png',
      '-i',
      'pipe:0',
      '-an',
      '-vf',
      'scale=in_range=pc:out_range=tv:out_color_matrix=bt709,format=yuv420p',
      '-c:v',
      'libx264',
      '-crf',
      '15',
      '-preset',
      'medium',
      '-threads',
      '4',
      '-movflags',
      '+faststart',
      '-colorspace',
      'bt709',
      '-color_primaries',
      'bt709',
      '-color_trc',
      'bt709',
      join(output, name + '.mp4'),
    ],
    { stdio: ['pipe', 'ignore', 'inherit'] },
  )
  const result = once(encoder, 'close')
  const frames = []
  try {
    for (let i = 0; i < fps * seconds; i++) {
      const t = i / fps
      const frame = await page.evaluate(
        async ({ t, fps, route }) => {
          const { level, guided } = window.copperbend
          const pose = guided(route, t)
          const { trees, counts, report } = await level.draw(pose, t, 1, 1 / fps, t === 0)
          await level.device.idle()
          await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
          return { time: t, pose, trees, counts, size: report.renderSize }
        },
        { t, fps, route },
      )
      assert.deepEqual(frame.size, [width, height])
      if (compare) assert.equal(frame.counts.plumes, 0)
      if (route === 8 && !compare) assert.ok(frame.counts.plumes > 0)
      const pixels = await page.screenshot({ type: 'png' })
      if (!encoder.stdin.write(pixels)) await once(encoder.stdin, 'drain')
      if (i % fps === 0 || i === fps * seconds - 1) {
        console.log(i, frame.time, frame.trees)
        await writeFile(join(output, prefix + '-' + String(i).padStart(3, '0') + '.png'), pixels)
      }
      frames.push(frame)
    }
  } finally {
    encoder.stdin.end()
  }
  assert.equal((await result)[0], 0)
  assert.deepEqual(errors, [])
  await writeFile(
    join(output, route === 3 ? 'movie.json' : name + '-movie.json'),
    JSON.stringify({ route, fps, seconds, farGrass: !compare, frames }),
  )
})
