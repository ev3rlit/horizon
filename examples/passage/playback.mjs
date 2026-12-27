// Start npm --prefix examples/passage run dev, or npm run demo:graphics for --embed.
// node examples/passage/playback.mjs [--quick | --embed] [--webgl2] [--offline]
import assert from 'node:assert/strict'
import { parseArgs } from 'node:util'
import { chromium } from 'playwright'
import { tsImport } from 'tsx/esm/api'

const { withGpuLock, within } = await tsImport(
  '../../packages/rendering/tools/gpu-guard.ts',
  import.meta.url,
)
const { shots, duration } = await tsImport('./sequence.ts', import.meta.url)
const { values } = parseArgs({
  options: {
    quick: { type: 'boolean' },
    embed: { type: 'boolean' },
    webgl2: { type: 'boolean' },
    offline: { type: 'boolean' },
  },
})
const api = values.webgl2 ? 'webgl2' : 'webgpu'
const address = values.offline
  ? new URL('../../artifacts/passage/Passage.html', import.meta.url)
  : new URL(values.embed ? 'http://127.0.0.1:5198/passage/index.html' : 'http://127.0.0.1:5197/')
address.searchParams.set('api', api)
if (values.embed) {
  address.searchParams.set('embed', '1')
  address.searchParams.set('width', '960')
}
const url = address.href

async function inspect(page) {
  // The soundtrack is an off-DOM HTMLAudioElement. Keep a reference to the actual player,
  // leaving its playback rate, clock, events and audio output untouched.
  await page.addInitScript(() => {
    window.Audio = new Proxy(window.Audio, {
      construct(target, args) {
        window.score = Reflect.construct(target, args)
        return window.score
      },
    })
  })
  await page.goto(url)
  await page.waitForSelector('canvas[data-api], #retry:not([hidden])', { timeout: 55_000 })
  assert.equal(
    await page.locator('canvas').getAttribute('data-api'),
    api,
    await page.locator('#status').textContent(),
  )
  await page.waitForFunction(() => window.score.readyState >= 1)
  return page.evaluate(() => {
    const canvas = document.querySelector('canvas')
    const info = { size: [canvas.width, canvas.height], duration: window.score.duration }
    if (canvas.dataset.api === 'webgpu') {
      const device = canvas.getContext('webgpu').getConfiguration().device
      const { vendor, architecture, description, isFallbackAdapter } = device.adapterInfo
      device.lost.then((reason) => (window.lost = reason.message || reason.reason))
      return { ...info, vendor, architecture, description, isFallbackAdapter }
    }
    const gl = canvas.getContext('webgl2')
    canvas.addEventListener('webglcontextlost', () => (window.lost = 'WebGL context lost'))
    const ext = gl.getExtension('WEBGL_debug_renderer_info')
    return {
      ...info,
      vendor: gl.getParameter(ext?.UNMASKED_VENDOR_WEBGL ?? gl.VENDOR),
      description: gl.getParameter(ext?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER),
    }
  })
}

async function embedded(page) {
  const noText = async () => assert.equal((await page.locator('body').innerText()).trim(), '')
  const fit = async (width, height) => {
    await page.setViewportSize({ width, height })
    await page.waitForFunction(() => {
      const canvas = document.querySelector('canvas')
      return (
        canvas.clientWidth === innerWidth &&
        canvas.clientHeight === innerHeight &&
        Math.max(canvas.width, canvas.height) === 960 &&
        Math.abs(canvas.width / canvas.height - innerWidth / innerHeight) < 0.003
      )
    })
    await noText()
  }
  await page.evaluate(() => {
    const stats = (window.profileEvents = { frames: 0, resets: 0, submitted: 0, invalid: [] })
    window.addEventListener('everlight-reset', () => stats.resets++)
    window.addEventListener('everlight-frame', ({ detail }) => {
      const { now, cpu, wait, report } = detail
      if (
        !Number.isFinite(now) ||
        !Number.isFinite(cpu) ||
        cpu < 0 ||
        wait !== 0 ||
        report.execution.submitted <= stats.submitted ||
        report.frame < 0 ||
        !report.passes.length
      )
        stats.invalid.push({ now, cpu, wait, frame: report.frame })
      stats.submitted = report.execution.submitted
      stats.frames++
    })
  })
  const resets = () => page.evaluate(() => window.profileEvents.resets)
  await fit(390, 844)
  assert.equal(await page.locator('canvas').getAttribute('data-mode'), 'preview')
  await page.tap('#go')
  await page.waitForFunction(() => !window.score.paused && window.score.currentTime > 0)
  await noText()
  assert.equal(await resets(), 0)
  assert.equal(await page.evaluate(() => window.profileEvents.frames), 0)
  await page.evaluate(() => {
    document.documentElement.dataset.profile = 'on'
  })
  await page.waitForFunction(() => window.profileEvents.frames >= 2)
  const beforeWalk = await resets()
  await page.tap('#skip')
  await page.waitForSelector('canvas[data-vehicle="foot"]')
  assert.ok((await resets()) > beforeWalk)
  await noText()
  await page.tap('#action')
  await page.waitForSelector('canvas[data-vehicle="ride"]')
  await noText()
  await page.tap('#camera')
  await page.tap('#brake')
  const beforePause = await resets()
  await page.tap('#rest')
  await page.waitForSelector('#resume')
  const paused = await resets()
  assert.ok(paused > beforePause)
  await fit(960, 540)
  assert.ok((await resets()) > paused)
  await page.tap('#resume')
  await page.tap('#action')
  await page.waitForSelector('canvas[data-vehicle="foot"]')
  await page.keyboard.press('r')
  await page.waitForFunction(() => document.querySelector('canvas').dataset.position === '[0,8,0]')
  await noText()
  const off = await page.evaluate(() => {
    delete document.documentElement.dataset.profile
    return {
      frame: Number(document.querySelector('canvas').dataset.frames),
      stats: window.profileEvents,
    }
  })
  await page.waitForFunction(
    (f) => Number(document.querySelector('canvas').dataset.frames) > f + 2,
    off.frame,
  )
  assert.deepEqual(off.stats.invalid, [])
  assert.ok(off.stats.frames > 2)
  assert.deepEqual(await page.evaluate(() => window.profileEvents), off.stats)
  return { embedded: true, tap: true, resize: true, profile: off.stats }
}

async function quick(page) {
  await page.click('#go')
  const moving = () =>
    page.waitForFunction(
      () => !window.score.paused && window.score.currentTime > 0.25 && window.score.currentTime < 5,
    )
  await moving()
  await page.keyboard.press('Space')
  await page.waitForFunction(
    () =>
      window.score.paused && +document.querySelector('canvas').dataset.time === window.score.currentTime,
  )
  const paused = await page.evaluate(() => window.score.currentTime)
  await page.waitForTimeout(250)
  assert.equal(await page.evaluate(() => window.score.currentTime), paused)
  const at = async (t) => {
    await page.waitForFunction(
      (t) =>
        !window.score.seeking &&
        window.score.currentTime === t &&
        Number(document.querySelector('canvas').dataset.time) === t,
      t,
    )
  }
  for (const t of [92, 41.5, 51.5, 23, 119]) {
    await page.locator('input').evaluate((slider, t) => {
      slider.valueAsNumber = t
      slider.dispatchEvent(new Event('input'))
    }, t)
    await at(t)
  }
  await page.click('#sound')
  assert.equal(await page.evaluate(() => window.score.muted), true)
  await page.keyboard.press('m')
  assert.equal(await page.evaluate(() => window.score.muted), false)
  await page.click('#toggle')
  await page.waitForFunction(() => window.score.ended)
  await page.waitForSelector('canvas[data-mode="walk"][data-position]')
  const state = () =>
    page.locator('canvas').evaluate((c) => ({
      position: JSON.parse(c.dataset.position),
      time: +c.dataset.time,
      steps: +c.dataset.steps,
      heading: +c.dataset.heading,
    }))
  const start = await state()
  assert.deepEqual(start.position, [0, 8, 0])
  await page.keyboard.down('Shift')
  await page.keyboard.down('w')
  await page.waitForFunction(() => +document.querySelector('canvas').dataset.steps >= 3)
  await page.keyboard.up('w')
  await page.keyboard.up('Shift')
  const walking = await state()
  assert.ok(walking.position[2] < -2)
  await page.mouse.move(640, 310)
  await page.mouse.down()
  await page.mouse.move(895, 285, { steps: 10 })
  await page.mouse.up()
  await page.waitForFunction(
    (h) => +document.querySelector('canvas').dataset.heading !== h,
    walking.heading,
  )
  await page.keyboard.press('p')
  await page.waitForSelector('#camp:not([hidden])')
  const stopped = await state()
  await page.waitForTimeout(200)
  assert.deepEqual(await state(), stopped)
  await page.click('#resume')
  await page.waitForFunction((t) => +document.querySelector('canvas').dataset.time > t, stopped.time)
  await page.keyboard.press('r')
  await page.waitForFunction(() => +document.querySelector('canvas').dataset.steps === 0)
  assert.deepEqual((await state()).position, start.position)
  await page.keyboard.press('p')
  await page.click('#replay')
  await moving()
  await page.click('#toggle')
  await page.click('#restart')
  await at(0)
  await page.click('#skip')
  await page.waitForSelector('canvas[data-mode="walk"]')
  return {
    paused,
    seek: [92, 41.5, 51.5, 23, 119],
    end: duration,
    walking,
    replay: true,
    skip: true,
    mute: true,
  }
}

// Both the final camera cut and Skip must lead to the same controllable bike.
async function travel(page) {
  const canvas = page.locator('canvas')
  const mode = (vehicle, timeout) =>
    page.waitForSelector(`canvas[data-mode="walk"][data-vehicle="${vehicle}"][data-bike-position]`, {
      timeout,
    })
  const state = () =>
    canvas.evaluate(({ dataset: d }) => ({
      time: Number(d.time),
      vehicle: d.vehicle,
      speed: Number(d.speed),
      position: JSON.parse(d.bikePosition),
      rider: JSON.parse(d.position),
    }))
  const distance = (a, b) => Math.hypot(a[0] - b[0], a[2] - b[2])
  const accelerate = async () => {
    await page.keyboard.down('w')
    await page.waitForFunction(() => +document.querySelector('canvas').dataset.speed > 4)
  }
  await mode('foot', 6000)
  const start = await state()
  assert.deepEqual(start.rider, [0, 8, 0])
  assert.equal(start.speed, 0)
  await canvas.evaluate((c) => {
    window.phases = [c.dataset.vehicle]
    new MutationObserver(() => {
      if (c.dataset.vehicle !== window.phases.at(-1)) window.phases.push(c.dataset.vehicle)
    }).observe(c, { attributes: true, attributeFilter: ['data-vehicle'] })
  })
  await page.keyboard.press('e')
  await mode('ride', 6000)
  await accelerate()
  await page.keyboard.down('Shift')
  await page.keyboard.down('d')
  await page.waitForFunction(
    (t) => +document.querySelector('canvas').dataset.time >= t + 0.4,
    (await state()).time,
  )
  await page.keyboard.up('d')
  await page.keyboard.up('Shift')
  await page.keyboard.up('w')
  await page.keyboard.press('p')
  await page.waitForSelector('#camp:not([hidden])')
  const moving = await state()
  assert.equal(moving.vehicle, 'ride')
  assert.ok(moving.speed > 0 && distance(moving.position, start.position) > 1)
  await page.waitForTimeout(250)
  assert.deepEqual(await state(), moving)
  await page.click('#resume')
  await page.keyboard.down('Space')
  await page.waitForFunction((t) => {
    const d = document.querySelector('canvas').dataset
    return +d.time > t && Math.abs(+d.speed) < 0.1
  }, moving.time)
  await page.keyboard.up('Space')
  await mode('ride', 6000)
  assert.ok(await page.locator('#camp').isHidden())

  await accelerate()
  await page.keyboard.up('w')
  await page.keyboard.press('e')
  await mode('foot', 8000)
  const parked = await state()
  assert.ok(Math.abs(parked.speed) < 0.1)
  assert.ok(distance(parked.position, start.position) > 1)
  assert.ok(await page.locator('#camp').isHidden())
  await page.keyboard.press('e')
  await mode('ride', 6000)
  assert.ok(distance((await state()).position, parked.position) < 0.2)
  await page.keyboard.press('r')
  await mode('foot', 6000)
  const reset = await state()
  assert.deepEqual(reset.rider, start.rider)
  assert.ok(distance(reset.position, start.position) < 0.01)
  assert.equal(reset.speed, 0)
  const phases = await page.evaluate(() => window.phases)
  assert.match(phases.join(' '), /^foot approach mount ride .*brake dismount foot .*mount ride foot$/)
  return { phases, moving, parked, reset: true }
}

async function full(page) {
  // These are intervals between submitted camera frames observed by rAF, not GPU timings.
  await page.evaluate(() => {
    const canvas = document.querySelector('canvas')
    const audio = window.score
    let previous = Number(canvas.dataset.frames)
    window.trace = []
    const frame = (now) => {
      const n = Number(canvas.dataset.frames)
      if (n !== previous && canvas.dataset.time <= audio.duration) {
        window.trace.push([
          now,
          Number(canvas.dataset.time),
          audio.currentTime,
          n - previous,
          audio.playbackRate,
        ])
        previous = n
      }
      if (window.trace.at(-1)?.[1] !== audio.duration) requestAnimationFrame(frame)
    }
    requestAnimationFrame(frame)
  })
  await page.click('#go')
  for (let t = 5; t <= duration; t += 5) {
    await page.waitForFunction((t) => {
      if (window.lost || !document.querySelector('#retry').hidden)
        throw Error(window.lost || 'Renderer failed')
      return window.trace.at(-1)?.[1] >= t
    }, t)
  }
  await page.waitForFunction(() => window.score.ended)
  await page.waitForSelector('canvas[data-mode="walk"][data-position]')
  const trace = await page.evaluate(() => window.trace)
  assert.ok(trace[0][1] < 1)
  assert.equal(trace.at(-1)[1], duration)
  const wallSeconds = (trace.at(-1)[0] - trace[0][0]) / 1000
  assert.ok(
    wallSeconds > duration - 2 && wallSeconds < duration + 5,
    'Unexpected elapsed time ' + wallSeconds,
  )
  const counts = shots.map(() => 0),
    intervals = []
  let maxDriftMs = 0
  for (const [i, [now, time, at, increment, rate]] of trace.entries()) {
    assert.equal(rate, 1)
    assert.equal(increment, 1, 'Missed frame in rAF trace')
    if (i) {
      assert.ok(time > trace[i - 1][1], 'Camera did not advance')
      intervals.push(now - trace[i - 1][0])
    }
    maxDriftMs = Math.max(maxDriftMs, Math.abs(time - at) * 1000)
    counts[shots.findLastIndex(([start]) => time >= start)]++
  }
  assert.ok(
    counts.every((n) => n > 0),
    'Missing shot',
  )
  intervals.sort((a, b) => a - b)
  return {
    wallSeconds,
    submitted: trace.length,
    shots: counts,
    end: trace.at(-1)[1],
    maxDriftMs,
    intervalMs: {
      p50: intervals[Math.floor(intervals.length * 0.5)],
      p95: intervals[Math.floor(intervals.length * 0.95)],
      max: intervals.at(-1),
      over50: intervals.filter((t) => t > 50).length,
    },
  }
}

await withGpuLock(async () => {
  const browser = await chromium.launch({
    channel: 'chrome',
    headless: true,
    chromiumSandbox: true,
    ignoreDefaultArgs: ['--enable-unsafe-swiftshader'],
    args: ['--enable-gpu'],
  })
  try {
    const page = await browser.newPage({
      viewport: { width: 1392, height: 600 },
      hasTouch: !!values.embed,
    })
    page.setDefaultTimeout(15_000)
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text())
    })
    const device = await within('open', 55_000, () => inspect(page))
    console.log({ url, browser: browser.version(), device })
    assert.equal(device.duration, 120)
    assert.ok(device.vendor || device.description)
    assert.ok(
      !device.isFallbackAdapter && !/swiftshader|llvmpipe|software/i.test(JSON.stringify(device)),
      'Software adapter',
    )
    const report = values.embed
      ? await embedded(page)
      : values.quick
        ? await quick(page)
        : await within('playback', 140_000, () => full(page))
    const bike = await travel(page)
    assert.equal(await page.evaluate(() => window.lost), undefined)
    assert.deepEqual(errors, [])
    console.log(JSON.stringify({ ...report, bike }, null, 2))
  } finally {
    await browser.close()
  }
})
