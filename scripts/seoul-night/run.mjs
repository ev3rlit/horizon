import { chromium } from 'playwright'
import { pathToFileURL } from 'node:url'
import { withGpuLock } from '../../packages/rendering/tools/gpu-guard.ts'
import assert from 'node:assert/strict'
import { writeFileSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { createHash } from 'node:crypto'
import { summarize } from './summary.mjs'

const [directory, action, variant] = process.argv.slice(2)
assert(directory && ['verify', 'measure', 'clip'].includes(action))
assert(['fixed', 'dynamic', 'walk'].includes(variant))
assert(action !== 'verify' || variant !== 'fixed')
assert(action !== 'clip' || variant === 'walk')
const folder = resolve(directory) + '/'
const file = folder + variant + '.html'
const hash = createHash('sha256').update(readFileSync(file)).digest('hex')
const args = ['--enable-automation', '--disable-frame-rate-limit', '--disable-gpu-vsync']
const result = { hash, when: new Date().toISOString(), args, variant, runs: [] }
const out = folder + variant + '.json'
async function trial(api, r) {
  const browser = await chromium.launch({
    channel: 'chrome',
    chromiumSandbox: true,
    headless: true,
    args,
    ignoreDefaultArgs: ['--enable-unsafe-swiftshader'],
  })
  try {
    const devtools = await browser.newBrowserCDPSession()
    const { gpu } = await devtools.send('SystemInfo.getInfo')
    const renderer = gpu.auxAttributes.glRenderer
    const { arguments: flags } = await devtools.send('Browser.getBrowserCommandLine')
    for (const arg of args) assert(flags.includes(arg))
    assert.doesNotMatch(renderer, /SwiftShader|llvmpipe/i)
    console.log(r, api, renderer, browser.version())
    const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 })
    const errors = []
    page.on('pageerror', (e) => errors.push(String(e).slice(0, 300)))
    page.on('console', (m) => {
      if (m.type() === 'error')
        (console.error(m.text().slice(0, 1000)), errors.push(m.text().slice(0, 300)))
    })
    await page.addInitScript(() => {
      if (navigator.gpu) {
        const orig = GPUAdapter.prototype.requestDevice
        GPUAdapter.prototype.requestDevice = async function (...args) {
          const device = await orig.apply(this, args)
          window.benchDevice = device
          window.benchAdapter = [this.info.vendor, this.info.architecture, this.info.isFallbackAdapter]
          return device
        }
      }
    })

    const start = variant === 'walk' ? 0 : 6
    const paused = variant === 'walk' || action !== 'measure'
    await page.goto(
      pathToFileURL(file).href +
        '?api=' +
        api +
        '&time=' +
        start +
        '&look=dream&lights=all&paused=' +
        Number(paused),
    )
    await page.waitForSelector('canvas[data-api]', { timeout: 32000 })
    if (action === 'clip') await clip(page)
    else if (action === 'verify') {
      if (variant === 'walk') await verifyWalk(page, api)
      else await verifyDynamic(page, api)
    } else {
      if (variant === 'walk') await measureWalk(page, r, api, renderer, browser)
      else await measureFixed(page, r, api, renderer, browser)
    }
    assert.deepEqual(errors, [])
  } finally {
    await browser.close()
  }
}

async function verifyWalk(page, api) {
  const cases = []
  for (const [mode, time, cam, label] of [
    ['cached', 6, 0, 'start'],
    ['cached', 6, 6, 'right'],
    ['cached', 6, 18, 'left'],
    ['cached', 6, 24, 'return'],
    ['full', 6, 0, 'fullstart'],
    ['full', 6, 6, 'fullright'],
    ['full', 6, 18, 'fullleft'],
    ['live', 9, 6, 'live'],
    ['cached', 6, 6, 'back'],
  ]) {
    const s = await page.evaluate(
      ([mode, t, cam]) => {
        window.setWalk(mode, t, true, cam)
        return window.snapshot()
      },
      [mode, time, cam],
    )
    const b = await page.screenshot({ path: folder + variant + '-' + api + '-' + label + '.png' })
    const sha = createHash('sha256').update(b).digest('hex')
    console.log(api, label, sha.slice(0, 9), s.epoch, s.passes.includes('emitEachFrame'))
    for (const k of ['emitEachFrame', 'solveEachFrame', 'offices'])
      assert.equal(s.passes.includes(k), mode !== 'cached' || label === 'back')
    assert(s.passes.includes('projectLayers'))
    cases.push({ label, mode, time, cam, sha, ...s })
    if (label === 'right' || label === 'live') {
      const proof = await page.evaluate(() => window.benchVerify())
      assert.equal(proof.n, 102592)
      assert.equal(proof.livePairs, 1873720)
      assert(proof.maxE < 0.0001 && proof.maxL < 0.0001)
      cases.at(-1).proof = proof
    }
  }
  const key = (i) => cases[i].sha
  assert.notEqual(key(0), key(1))
  assert.notEqual(key(1), key(2))
  for (const [a, b] of [
    [0, 3],
    [0, 4],
    [1, 5],
    [2, 6],
    [1, 8],
  ])
    assert.equal(key(a), key(b))
  writeFileSync(folder + variant + '-' + api + '.json', JSON.stringify(cases, null, 2))
}

async function verifyDynamic(page, api) {
  const proof = await page.evaluate(() => window.benchVerify())
  console.log(api, proof)
  await page.screenshot({ path: folder + variant + '-' + api + '.png' })
  await page.keyboard.press('Space')
  await page.waitForTimeout(700)
  await page.keyboard.press('Space')
  const second = await page.evaluate(() => window.benchVerify())
  console.log(api, second)
  writeFileSync(folder + variant + '-' + api + '.json', JSON.stringify([proof, second], null, 2))
  for (const a of [proof, second]) {
    assert.equal(a.live, 102592)
    assert.equal(a.m, 7904)
    assert.equal(a.pairs, a.livePairs)
    assert(a.maxL < 0.0001 && a.maxE < 0.0001)
    for (const id of [
      'emitEachFrame',
      'solveEachFrame',
      'offices',
      'glints',
      'develop',
      'printFilm',
      'display',
    ])
      assert(a.passes.includes(id))
  }
  assert.notEqual(proof.check, second.check)
  assert.notEqual(proof.sum, second.sum)
}

async function clip(page) {
  const { appendFileSync } = await import('node:fs')
  const dest = folder + 'travel.h264'
  writeFileSync(dest, '')
  await page.exposeFunction('storeBatch', (b) => appendFileSync(dest, Buffer.from(b, 'base64')))
  const n = await page.evaluate(async () => {
    const canvas = document.querySelector('canvas')
    const cfg = {
      width: 1920,
      height: 1080,
      framerate: 30,
      bitrate: 14000000,
      codec: 'avc1.64002a',
      latencyMode: 'realtime',
      avc: { format: 'annexb' },
    }
    if (!(await VideoEncoder.isConfigSupported(cfg)).supported) throw Error('H264 encoding unsupported')
    let problem = null,
      count = 0,
      block = [],
      size = 0
    const encoder = new VideoEncoder({
      error: (e) => (problem = e),
      output: (chunk) => {
        const b = new Uint8Array(chunk.byteLength)
        chunk.copyTo(b)
        block.push(b)
        size += b.length
        count++
      },
    })
    encoder.configure(cfg)
    async function send() {
      const bytes = new Uint8Array(size)
      let offset = 0
      for (const b of block) {
        bytes.set(b, offset)
        offset += b.length
      }
      let s = ''
      for (let j = 0; j < bytes.length; j += 16384)
        s += String.fromCharCode(...bytes.subarray(j, j + 16384))
      await window.storeBatch(btoa(s))
      block = []
      size = 0
    }
    for (let i = 0; i < 720; i++) {
      window.walkStep('cached', i / 30, false)
      const frame = new VideoFrame(canvas, { timestamp: Math.round((i * 1e6) / 30), duration: 33333 })
      encoder.encode(frame, { keyFrame: i % 60 === 0 })
      frame.close()
      if (encoder.encodeQueueSize >= 4 || i % 60 === 59) await encoder.flush()
      if (problem) throw problem
      if (size > 1048576) await send()
      if (i % 10 === 9) await new Promise(requestAnimationFrame)
    }
    await encoder.flush()
    await send()
    encoder.close()
    return count
  })
  console.log(n, 'frames encoded')
  assert.equal(n, 720)
}

async function measureWalk(page, r, api, renderer, browser) {
  const orders = [
    ['fixed', 'cached', 'full', 'live'],
    ['live', 'full', 'cached', 'fixed'],
    ['full', 'fixed', 'live', 'cached'],
  ]
  for (const label of orders[r - 1]) {
    const data = await page.evaluate(async (label) => {
      const c = document.querySelector('canvas')
      const mode = label === 'fixed' ? 'cached' : label
      const fixed = label === 'fixed'
      const gl = window.benchDevice ? null : c.getContext('webgl2')
      const setup = {
        api: c.dataset.api,
        width: c.width,
        height: c.height,
        adapter: window.benchAdapter,
        emitters: +c.dataset.emitters,
        look: c.dataset.look,
      }
      if (
        setup.width !== 1920 ||
        setup.height !== 1080 ||
        setup.emitters !== 102592 ||
        setup.look !== 'dream' ||
        c.dataset.paused !== 'true' ||
        setup.adapter?.[2]
      )
        throw Error('setup')
      const flush = async () => {
        if (gl) {
          const px = new Uint8Array(4)
          gl.readPixels(960, 540, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px)
          if (gl.getError() !== gl.NO_ERROR || gl.isContextLost()) throw Error('GL error')
          return [...px]
        }
        await window.benchDevice.queue.onSubmittedWorkDone()
      }
      async function batch(warm) {
        return new Promise((resolve, reject) => {
          const wall = []
          let i = 0
          function render() {
            try {
              if (!c.isConnected || document.hidden) throw Error('interrupted')
              if (i === 0) wall.push(performance.now())
              window.walkStep(mode, (i + (warm ? -75 : 0)) / 30, fixed)
              wall.push(performance.now())
              if (++i < (warm ? 75 : 720)) requestAnimationFrame(render)
              else resolve(wall)
            } catch (e) {
              reject(e)
            }
          }
          requestAnimationFrame(render)
        })
      }
      await batch(true)
      await flush()
      const before = window.snapshot(),
        start = window.submittedCount()
      const wall = await batch(false)
      const pixel = await flush(),
        done = performance.now()
      const after = window.snapshot(),
        submitted = window.submittedCount() - start
      return { wall, done, pixel, before, after, submitted, setup }
    }, label)
    const summary = summarize(data)
    console.log(api, r, label, JSON.stringify(summary))
    assert.equal(data.setup.api, api)
    assert.equal(data.submitted, 720)
    const work = label === 'live' || label === 'full'
    assert.equal(data.after.epoch - data.before.epoch, work ? 720 : 0)
    assert.equal(data.after.passes.includes('solveEachFrame'), work)
    assert(data.after.passes.includes('projectLayers'))

    result.runs.push({ r, api, label, renderer, browser: browser.version(), summary, ...data })
    writeFileSync(out, JSON.stringify(result, null, 2))
  }
}

async function measureFixed(page, r, api, renderer, browser) {
  const data = await page.evaluate(async (api) => {
    const c = document.querySelector('canvas')
    const setup = {
      api: c.dataset.api,
      w: c.width,
      h: c.height,
      adapter: window.benchAdapter,
      look: c.dataset.look,
      count: +c.dataset.emitters,
      dpr: devicePixelRatio,
    }
    if (
      setup.api !== api ||
      setup.w !== 1920 ||
      setup.h !== 1080 ||
      setup.look !== 'dream' ||
      setup.count !== 102592 ||
      setup.adapter?.[2]
    )
      throw Error(JSON.stringify(setup))
    const gl = api === 'webgl2' ? c.getContext('webgl2') : null
    if (gl) {
      const debug = gl.getExtension('WEBGL_debug_renderer_info')
      setup.renderer = debug
        ? gl.getParameter(debug.UNMASKED_RENDERER_WEBGL)
        : gl.getParameter(gl.RENDERER)
      if (/SwiftShader|llvmpipe/i.test(setup.renderer)) throw Error(setup.renderer)
    }
    const flush = async () => {
      if (gl) {
        const px = new Uint8Array(4)
        gl.readPixels(960, 540, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px)
        if (gl.isContextLost() || gl.getError() !== gl.NO_ERROR) throw Error('WebGL failed')
        return [...px]
      } else await window.benchDevice.queue.onSubmittedWorkDone()
    }
    await new Promise((r) => setTimeout(r, 2000))
    await flush()
    const times = [],
      wall = []
    let firstSubmit = 0
    let last = ''
    return new Promise((resolve, reject) => {
      const limit = setTimeout(() => reject(Error('frame timeout')), 42000)
      async function sample() {
        try {
          if (
            !c.isConnected ||
            document.hidden ||
            +c.dataset.emitters !== 102592 ||
            c.dataset.paused !== 'false'
          )
            throw Error('interrupted')
          if (last !== c.dataset.time) {
            last = c.dataset.time
            wall.push(performance.now())
            times.push(+last * 1000)
            if (wall.length === 1) firstSubmit = window.submittedCount?.()
          }
          if (times.length >= 721 && wall.at(-1) - wall[0] >= 8000) {
            const submitted = firstSubmit === undefined ? null : window.submittedCount() - firstSubmit
            const pixel = await flush()
            const done = performance.now()
            clearTimeout(limit)
            resolve({ setup, wall, times, done, pixel, submitted })
          } else requestAnimationFrame(sample)
        } catch (e) {
          reject(e)
        }
      }
      requestAnimationFrame(sample)
    })
  }, api)

  const summary = summarize(data)
  console.log(api, JSON.stringify(summary), data.submitted)
  if (variant === 'dynamic') assert.equal(summary.frames, data.submitted)
  result.runs.push({ r, api, renderer, browser: browser.version(), summary, ...data })
  writeFileSync(out, JSON.stringify(result, null, 2))
  return summary
}

await withGpuLock(async () => {
  const rounds = action === 'measure' ? 3 : 1
  for (let r = 1; r <= rounds; r++) {
    const apis = action === 'clip' ? ['webgl2'] : r === 2 ? ['webgl2', 'webgpu'] : ['webgpu', 'webgl2']
    for (const api of apis) await trial(api, r)
  }
})
