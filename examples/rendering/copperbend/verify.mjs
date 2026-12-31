import { writeFile } from 'node:fs/promises'
import { exercise, watershed } from './exercise.mjs'
import { replay, summarise } from './capture.mjs'
import { join } from 'node:path'
import { onDevice } from './browser.mjs'
import { output, bundle } from './build.mjs'

const [api = 'webgpu', h = '1080', shots = '1', tag = 'test', seed = '703', start = '1'] =
  process.argv.slice(2)
if (
  !['webgpu', 'webgl2'].includes(api) ||
  !['1080', '2160'].includes(h) ||
  !/^\d+$/.test(seed) ||
  !/^[\w-]+$/.test(tag) ||
  !/^[1-8]$/.test(start)
)
  throw Error('Expected api, height, shot list, tag and optional seed')
if (!/^(live|exercise|watershed|pilot|[\d+.,:\-]+)$/.test(shots)) throw Error('Unexpected shot list')
await onDevice(async (browser) => {
  const url = (await bundle()) + '?seed=' + seed + '&api=' + api + '&h=' + h + '&view=' + start
  const height = Number(h),
    width = (height * 16) / 9
  const page = await browser.newPage({ viewport: { width, height } })
  page.on('console', (msg) => {
    if (msg.type() !== 'info') console.log(msg.text().slice(0, 1800))
  })
  page.on('pageerror', (e) => console.log(String(e).slice(0, 2700)))
  if (shots === 'live') {
    await page.goto(url + '&hud=0')
    await page.waitForSelector('canvas[data-ready]')
    await page.keyboard.press('Space')
    const replay = await page.evaluate(async () => {
      const canvas = document.querySelector('canvas'),
        samples = []
      const start = performance.now()
      while (performance.now() - start < 23000) {
        const t = await new Promise((resolve) => requestAnimationFrame(resolve))
        if (canvas.dataset.error) throw Error(canvas.dataset.error)
        const { frame, time, trees, size, view } = canvas.dataset
        if (view === '0') samples.push([t, +frame, +time, +trees, size])
        if (samples.length && +time >= 15) break
      }
      return { samples, duration: performance.now() - start }
    })
    await writeFile(join(output, tag + '.json'), JSON.stringify(replay))
    const { samples, duration } = replay
    const intervals = samples
      .slice(1)
      .map((row, i) => row[0] - samples[i][0])
      .sort((a, b) => a - b)
    if (
      samples.length < 2 ||
      samples.at(-1)[2] < 15 ||
      samples.some((row, i) => row[4] !== width + 'x' + height || (i && row[2] < samples[i - 1][2]))
    )
      throw Error('Incomplete flight')
    console.log({
      duration,
      frames: samples.length,
      first: samples[0],
      last: samples.at(-1),
      p95: intervals[Math.ceil(0.95 * intervals.length) - 1],
      max: intervals.at(-1),
    })
    return
  }
  if (shots === 'exercise' || shots === 'watershed') {
    await page.goto(url)
    const report = await (shots === 'exercise' ? exercise : watershed)(page, tag)
    console.log(report)
    await writeFile(join(output, tag + '.json'), JSON.stringify(report, null, 2))
    return
  }
  await page.goto(url + '&inspect=1')
  await page.waitForFunction(
    () =>
      window.copperbend?.state ||
      document.body.dataset.error ||
      document.querySelector('canvas')?.dataset.error,
  )
  const error = await page.evaluate(
    () => document.body.dataset.error ?? document.querySelector('canvas')?.dataset.error,
  )
  if (error) throw new Error(error)
  console.log(
    'first upload',
    await page.evaluate(() => window.copperbend.state.metrics['render.streaming.upload.bytes']),
  )
  if (shots === 'pilot') {
    const data = await page.evaluate(replay, { intervals: 90, warmup: 25, path: Number(start) })
    console.log(JSON.stringify(summarise(data)))
    await writeFile(join(output, tag + '.json'), JSON.stringify(data))
    return
  }
  for (const id of shots.split(',')) {
    const state = await page.evaluate(async (id) => {
      const [n, x, y, s, yaw, pitch, fov] = id.split(':').map(Number)
      const state = await window.copperbend.draw(
        n,
        x === undefined ? undefined : { x, y, s, yaw, pitch, fov },
      )
      await window.copperbend.level.device.idle()
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      return state
    }, id)
    const { trees, total, counts, terrain, pose, cpu, frame, metrics } = state
    console.log({
      id,
      trees,
      total,
      counts,
      terrain,
      pose,
      cpu,
      frame,
      triangles: metrics['render.geometry.triangles'],
    })
    await page.screenshot({ path: join(output, tag + '-' + id + '.png') })
  }
})
