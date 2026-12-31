// Compare real offline WebGL buffers at the same animation timestamps. No
// scene, shader, input handler or asset in the shipped HTML is replaced.
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright'

const files = process.argv.slice(2)
assert(files.length >= 2, 'Pass the P0 page and one or more candidate HTML files')
const browser = await chromium.launch({ channel: 'chrome', headless: true })
try {
  for (const [width, height, hasTouch] of [
    [1220, 760, false],
    [390, 844, true],
  ]) {
    let reference
    for (const file of files) {
      const page = await browser.newPage({
        viewport: { width, height },
        hasTouch,
        isMobile: hasTouch,
        deviceScaleFactor: 1,
      })
      const address = pathToFileURL(resolve(file)).href
      const errors = []
      page.on('pageerror', (error) => errors.push(error.message))
      page.on('request', (r) => {
        if (r.url() !== address && !r.url().startsWith('data:')) errors.push(r.url())
      })
      try {
        await page.addInitScript(() => {
          let pending
          window.requestAnimationFrame = (fn) => {
            if (pending) throw Error('Unexpected concurrent animation')
            pending = fn
            return 1
          }
          window.frameAt = (time) => {
            const fn = pending
            pending = undefined
            fn(time)
          }
        })
        await page.goto(address)
        await page.waitForSelector('#loading', { state: 'hidden', timeout: 18000 })
        const frames = await page.evaluate(async () => {
          const scene = document.querySelector('#scene')
          const gl = scene.getContext('webgl2')
          if (!gl) throw Error('WebGL 2 is unavailable')
          const info = gl.getExtension('WEBGL_debug_renderer_info')
          const renderer = info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : null
          const hex = async (pixels) =>
            Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', pixels)), (n) =>
              n.toString(16).padStart(2, '0'),
            ).join('')
          async function capture(ms) {
            window.frameAt(ms)
            const pixels = new Uint8Array(scene.width * scene.height * 4)
            gl.readPixels(0, 0, scene.width, scene.height, gl.RGBA, gl.UNSIGNED_BYTE, pixels)
            if (gl.getError() !== gl.NO_ERROR || gl.isContextLost())
              throw Error('Invalid WebGL readback')
            let changes = 0
            for (let i = 4; i < pixels.length; i += 4) if (pixels[i] !== pixels[0]) changes++
            if (changes < 100) throw Error('Flat frame')
            return { ms, changes, hash: await hex(pixels) }
          }
          const initial = await capture(100)
          document.querySelector('#jump').click()
          window.frameAt(200)
          window.frameAt(300)
          const jump = await capture(400)
          scene.dispatchEvent(new WheelEvent('wheel', { deltaY: 155, bubbles: true }))
          return { size: [scene.width, scene.height], renderer, initial, jump, zoom: await capture(500) }
        })
        assert.deepEqual(errors, [])
        assert.deepEqual(frames.size, [width, height])
        assert.equal(new Set([frames.initial.hash, frames.jump.hash, frames.zoom.hash]).size, 3)
        reference ??= frames
        assert.deepEqual(frames, reference, file)
        console.log(JSON.stringify({ chrome: browser.version(), file, width, height, hasTouch, frames }))
      } finally {
        await page.close()
      }
    }
  }
} finally {
  await browser.close()
}
