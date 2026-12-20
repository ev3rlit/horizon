import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { PNG } from 'pngjs'

// Read the actual translucent layer. No renderer counters, synthetic clock,
// or changes to the game's random state are used for this comparison.
export function observeBursts(page, dir, off) {
  const layer = page.locator('canvas.game-vfx')
  const history = new Map()
  const samples = []
  const absent = async () => assert.equal(await layer.count(), 0)
  async function inspect(tag, frame) {
    if (off || ['blocked', 'reduced', 'restart'].includes(tag)) {
      await absent()
      samples.push({ tag, visible: false })
      return
    }
    assert.equal(await layer.count(), 1, tag)
    const raw = await layer.evaluate((canvas) => ({
      png: canvas.toDataURL(),
      hidden: canvas.getAttribute('aria-hidden'),
      events: getComputedStyle(canvas).pointerEvents,
    }))
    assert.equal(raw.hidden, 'true')
    assert.equal(raw.events, 'none')
    const bytes = Buffer.from(raw.png.split(',')[1], 'base64')
    await writeFile(dir + '/vfx-' + tag + '.png', bytes)
    const { width, height, data } = PNG.sync.read(bytes)
    let area = 0,
      coverage = 0
    for (let i = 3; i < data.length; i += 4) {
      area += data[i] > 0 ? 1 : 0
      coverage += data[i]
    }
    assert.ok(area > 150, tag + ' has no visible burst')
    if (['replay', 'restored', 'fault'].includes(tag)) {
      const previous = history.get({ replay: 'hit', restored: 'active', fault: 'second' }[tag])
      assert.ok(data.equals(previous), tag + ' changed pixels')
    }
    if (tag === 'active') assert.ok(data.equals(history.get('hit')), 'restart changed the first burst')
    if (tag === 'seek-future' || tag === 'recovered')
      assert.ok(data.equals(history.get('future')), tag + ' changed pixels')
    history.set(tag, data)
    const sample = { tag, width, height, area, coverage }
    // The front of the sphere is at z = 8 - 1. Measure the annulus by
    // scanning the image along 128 spokes at the first three key times.
    if (['hit', 'return', 'rest'].includes(tag)) {
      const t = Math.round((frame / 24) * 1e6) / 1e6
      const meters = 0.04 + ((1.16 - 0.04) * t) / 0.32
      const expected = (meters * height) / (14 * Math.tan((24 * Math.PI) / 180))
      const rays = 128
      // Estimate the ring independent of its expected physical position.
      // Subtract both flanks to suppress the broad dust and the central mark.
      const alpha = (r, i) => {
        const angle = (i * 2 * Math.PI) / rays
        const x = Math.floor(width / 2 + r * Math.cos(angle))
        const y = Math.floor(height / 2 + r * Math.sin(angle))
        return data[4 * (y * width + x) + 3]
      }
      const intensity = Array.from({ length: Math.floor(Math.min(width, height) * 0.45) }, (_, r) => {
        let energy = 0
        for (let i = 0; i < rays; i++) energy += alpha(r, i)
        return energy / rays
      })
      const edge = Math.max(4, Math.round(height * 0.0075))
      let measured = 0,
        score = 0
      for (let r = edge; r < intensity.length - edge; r++) {
        const contrast = intensity[r] - 0.5 * (intensity[r - edge] + intensity[r + edge])
        if (contrast > score) {
          measured = r
          score = contrast
        }
      }
      let count = 0
      for (let i = 0; i < rays; i++) if (alpha(measured, i) > 12) count++
      assert.ok(count >= 110, tag + ' incomplete ring ' + count)
      Object.assign(sample, { frame, expected, measured, rays: count, score })
      assert.ok(Math.abs(measured - expected) <= 2, JSON.stringify(sample))
    }
    samples.push(sample)
  }
  return {
    absent,
    inspect,
    save: () => writeFile(dir + '/bursts.json', JSON.stringify(samples, null, 2)),
  }
}

/** From the last shot of the standard trace, put a shield at 26, then
 * remove it and hit at 30. The denial at 26 must cut off both later inputs. */
export async function branchProbe(page, dir, off, bursts, seek) {
  const item = (name) => page.locator('[data-widget="' + name + '"]')
  const aim = async (frame) => seek(page, frame)
  const records = []
  async function press(id) {
    const b = await item(id).boundingBox()
    assert.ok(b)
    await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2)
  }
  async function check(action, hp, hits, visible) {
    await page.waitForFunction((n) => window.signals().pitches.length >= n, hits, { timeout: 5000 })
    const signals = await page.evaluate(() => window.signals())
    const health = Number(await item('health').getAttribute('aria-valuenow')) * 100
    records.push({ action, hp: health, tones: signals.pitches.length, flashes: signals.flashes })
    assert.equal(health, hp, action)
    assert.equal(signals.pitches.length, hits, action)
    assert.equal(signals.flashes, off ? 0 : hits, action)
    if (visible) await bursts.inspect(action)
    else await bursts.absent()
  }
  try {
    await aim(26)
    await press('shield')
    await check('protected', 75, 5, false)
    await aim(30)
    await press('shield')
    await press('fire')
    await page.waitForFunction(() => window.signals().peaks[5] > 0.001)
    await aim(32)
    await check('future', 50, 6, true)
    await aim(26)
    await check('past', 75, 6, false)
    await aim(32)
    await check('seek-future', 50, 6, true)
    await aim(26)
    await press('fire')
    assert.equal(await item('feedback').textContent(), '방어막이 막았습니다')
    await aim(32)
    await check('rejected-branch', 75, 6, false)
    assert.equal(await item('shield').getAttribute('aria-label'), '방어막 해제')
    await press('shield')
    // Choose another 24 Hz interval of exactly 83,333 ticks, matching 30 → 32.
    await aim(33)
    if (!off)
      await page.evaluate(() => {
        const painter = CanvasRenderingContext2D.prototype
        const arc = painter.arc
        painter.arc = function (...args) {
          if (this.canvas.classList.contains('game-vfx')) {
            painter.arc = arc
            throw new Error('burst device interrupted')
          }
          return arc.apply(this, args)
        }
      })
    await press('fire')
    await page.waitForFunction(() => window.signals().peaks[6] > 0.001)
    await check(off ? 'disabled' : 'device-error', 50, 7, false)
    if (!off) {
      assert.equal(await page.locator('#error').textContent(), 'burst device interrupted')
      // The first Escape releases focus from the fire button. The second
      // reaches the Player and dismisses the device error.
      await page.keyboard.press('Escape')
      assert.equal(await page.locator('#error').textContent(), 'burst device interrupted')
      await page.keyboard.press('Escape')
    }
    await aim(35)
    await check('recovered', 50, 7, true)
    assert.equal(await page.locator('#error').textContent(), '')
  } finally {
    await writeFile(dir + '/branch.json', JSON.stringify(records, null, 2))
  }
}
