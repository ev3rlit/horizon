import assert from 'node:assert/strict'
import { readFile, mkdir, writeFile } from 'node:fs/promises'
import { PNG } from 'pngjs'
import { browserTest } from './browser.mjs'
import { launch } from '../../../tests/launch.mjs'
import { checkPlayerModules } from './player-modules.mjs'
import { observeBursts, branchProbe } from './impact-vfx.mjs'
import { attachAudioProbe } from './player-sound-probe.mjs'
import { parseWorld } from '../../../packages/engine/src/world.ts'
import { compileGame } from '../../../packages/engine/src/composition/index.ts'
import { impact, health, heat, shield } from '../../../works/impact.ts'

const off = process.env.VFX_OFF === '1'
const dir = process.env.OUT ?? 'artifacts/engine/impact'
await mkdir(dir, { recursive: true })
const world = impact.attach(parseWorld(await readFile('examples/studio/worlds/01-boreal.json', 'utf8')))
const plan = compileGame(world.simulation.game)
const commands = [
  'fire',
  'shield',
  'fire',
  'fire',
  'fire',
  'cool',
  'fire',
  'fire',
  'fire',
  'restart',
  'shield',
  'fire',
]
const expected = [100, 100, 75, 50, 50, 50, 25, 0, 0, 100, 100, 75]
const faults = new Map([
  [0, 'target.shielded'],
  [4, 'emitter.fault'],
  [8, 'target.depleted'],
])
const messages = new Map([
  [0, '방어막이 막았습니다'],
  [4, '발사기 고장 · 냉각 필요'],
  [8, '표적이 파괴되었습니다'],
  [9, '표적 준비 · 방어막 켜짐'],
])
function replay() {
  const events = []
  const start = () =>
    plan.create({ seed: world.seed, inputs: world.simulation.inputs, onEmit: (out) => events.push(out) })
  let run = start()
  try {
    return commands.map((command, i) => {
      if (command === 'restart') {
        run.dispose()
        run = start()
      }
      const result = command === 'restart' ? { ok: true } : impact.connect(run).act(command)
      const code = result.ok ? undefined : result.error.code
      assert.equal(code, faults.get(i))
      assert.equal(run.read(health), expected[i])
      return {
        command,
        hp: run.read(health),
        temperature: run.read(heat),
        shield: run.read(shield),
        code,
        hits: events.filter((o) => o.name === 'contact').map((o) => o.value),
      }
    })
  } finally {
    run.dispose()
  }
}
function luminance(image) {
  const { width, height, data } = PNG.sync.read(image)
  let sum = 0,
    n = 0
  for (let y = Math.ceil(height * 0.27); y < height * 0.75; y += 3)
    for (let x = Math.ceil(width * 0.12); x < width * 0.53; x += 3) {
      const index = 4 * (width * y + x)
      sum += data[index] * 0.2126 + data[index + 1] * 0.7152 + data[index + 2] * 0.0722
      n++
    }
  return sum / n
}
const report = [],
  angles = [],
  errors = []

// Locate the reticle relative to the physical health bar. The phase of
// its fourth angular harmonic measures the four arms modulo a quarter
// turn; the circular rim contributes no preferred angle.
async function direction(bar) {
  return bar.evaluate((el) => {
    const box = el.getBoundingClientRect()
    const canvas = document.querySelector('canvas.game-ui')
    const bounds = canvas.getBoundingClientRect()
    const sx = canvas.width / bounds.width,
      sy = canvas.height / bounds.height
    const scale = box.height / 9
    const cx = (box.left + 11 * scale - bounds.left) * sx
    const cy = (box.top - 21 * scale - bounds.top) * sy
    const x0 = Math.floor(cx - 12 * scale * sx),
      y0 = Math.floor(cy - 12 * scale * sy)
    const pixels = canvas
      .getContext('2d')
      .getImageData(x0, y0, Math.ceil(24 * scale * sx), Math.ceil(24 * scale * sy))
    let x = 0,
      y = 0,
      sum = 0
    for (let j = 0; j < pixels.height; ++j)
      for (let i = 0; i < pixels.width; ++i) {
        const u = (x0 + i + 0.5 - cx) / sx / scale,
          v = (y0 + j + 0.5 - cy) / sy / scale
        const r = Math.hypot(u, v)
        if (r < 4 || r > 11) continue
        const weight = Math.max(0, pixels.data[(j * pixels.width + i) * 4 + 1] - 65)
        const angle = 4 * Math.atan2(v, u)
        x += weight * Math.cos(angle)
        y += weight * Math.sin(angle)
        sum += weight
      }
    return {
      degrees: (Math.atan2(y, x) * 45) / Math.PI,
      strength: Math.hypot(x, y) / sum,
      scale,
      dpr: sx,
    }
  })
}
async function settle(page) {
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
  )
}
async function seek(page, index) {
  await page.keyboard.press('j')
  const input = page.locator('form input')
  await input.fill(String(index))
  await input.press('Enter')
  await page.locator('form').waitFor({ state: 'hidden' })
  await settle(page)
}
async function probe(page, visit) {
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (msg) => {
    if (msg.type() === 'error' || /GPUValidationError|GL_INVALID/.test(msg.text()))
      errors.push(msg.text().slice(0, 256))
  })
  const item = (id) => page.locator('[data-widget="' + id + '"]')
  const states = replay()
  const bursts = observeBursts(page, dir, off)
  async function checkAim(step, tag, angle, frame) {
    const hits = states[step].hits.length
    if (frame !== undefined) await seek(page, frame)
    await bursts.inspect(tag, frame)
    const measured = await direction(item('health'))
    const delta = Math.abs(((measured.degrees - angle + 135) % 90) - 45)
    const reading = { step, tag, frame, angle, ...measured, delta }
    angles.push(reading)
    await page.screenshot({ path: dir + '/aim-' + tag + '.png' })
    assert.ok(measured.strength > 0.05 && delta < 4, JSON.stringify(reading))
    const signals = await page.evaluate(() => window.signals())
    assert.equal(signals.flashes, off ? 0 : hits)
    assert.equal(signals.pitches.length, hits)
    assert.equal(Number(await item('health').getAttribute('aria-valuenow')), states[step].hp / 100)
  }
  try {
    await visit()
    await item('fire').waitFor({ state: 'attached', timeout: 90000 })
    await page.keyboard.press('h')
    if (process.env.ASAR) {
      const modules = await checkPlayerModules(page, 'impact')
      await writeFile(dir + '/modules.json', JSON.stringify(modules, null, 2))
    }
    await attachAudioProbe(page)
    await page.evaluate(() => {
      const peaks = [],
        pitches = []
      let flashes = 0
      const start = OscillatorNode.prototype.start
      OscillatorNode.prototype.start = function (...args) {
        pitches.push(this.frequency.value)
        return start.apply(this, args)
      }
      const observer = new MutationObserver((changes) => {
        for (const change of changes)
          for (const node of change.addedNodes)
            if (node instanceof HTMLElement && node.classList.contains('game-flash')) flashes++
      })
      observer.observe(document.body, { childList: true })
      const timer = setInterval(
        () =>
          window.fieldInfo().forEach(({ rms }, i) => {
            peaks[i] = Math.max(peaks[i] ?? 0, rms)
          }),
        10,
      )
      window.signals = () => ({ peaks, pitches, flashes })
      window.addEventListener(
        'pagehide',
        () => {
          clearInterval(timer)
          observer.disconnect()
        },
        { once: true },
      )
    })
    assert.equal(await item('health').getAttribute('aria-valuenow'), '1')
    assert.equal(await item('feedback').getAttribute('aria-live'), 'polite')
    const initial = luminance(await page.screenshot({ path: dir + '/initial.png' }))
    for (const [i, state] of states.entries()) {
      const { command, hp, temperature, hits } = state
      const r = await item(command).boundingBox()
      assert.ok(r && r.height >= 48)
      await page.mouse.click(r.x + r.width / 2, r.y + r.height / 2)
      if (hits.length > (states[i - 1]?.hits.length ?? 0)) {
        await page.waitForFunction((n) => window.signals().peaks[n - 1] > 0.001, hits.length, {
          timeout: 5000,
        })
        await page.locator('.game-flash').waitFor({ state: 'detached' })
      }
      const pixel = await item('health').evaluate((el) => {
        const bar = el.getBoundingClientRect()
        const canvas = document.querySelector('canvas.game-ui')
        const crop = canvas.getBoundingClientRect(),
          scale = canvas.width / crop.width
        const x = Math.round((bar.x - crop.x) * scale),
          y = Math.round((bar.y - crop.y + bar.height / 2) * scale),
          width = Math.round(bar.width * scale)
        const data = canvas.getContext('2d').getImageData(x, y, width, 1).data
        let filled = 0
        for (let i = 0; i < width; i++) if (data[i * 4 + 1] > 190 && data[i * 4 + 2] > 180) filled++
        return { filled, width }
      })
      const message = await item('feedback').textContent()
      const signals = await page.evaluate(() => window.signals())
      const luma = luminance(await page.screenshot({ path: dir + '/' + i + '-' + command + '.png' }))
      report.push({ i, state, message, pixel, luma, signals })
      if (messages.has(i)) assert.equal(message, messages.get(i))
      assert.equal(Number(await item('health').getAttribute('aria-valuenow')), hp / 100)
      assert.equal(Number(await item('heat').getAttribute('aria-valuenow')), temperature / 2)
      assert.equal(
        await item('shield').getAttribute('aria-label'),
        state.shield ? '방어막 해제' : '방어막 켜기',
      )
      assert.ok(Math.abs(pixel.filled - (pixel.width * hp) / 100) <= 2)
      assert.equal(signals.flashes, off ? 0 : hits.length)
      assert.deepEqual(
        signals.pitches,
        hits.map(() => 220),
      )
      assert.equal(signals.peaks.length, hits.length)
      if (i === 0) {
        await checkAim(i, 'blocked', 0, 2)
        await seek(page, 0)
      }
      if (i === 2) {
        await checkAim(i, 'hit', 42, 2)
        await checkAim(i, 'return', -15, 4)
        await checkAim(i, 'rest', 0, 6)
        await seek(page, 24)
        await bursts.absent()
        await checkAim(i, 'replay', 42, 2)
        await seek(page, 0)
      }
      if (i === 3) await checkAim(i, 'second', 42, 2)
      if (i === 4) {
        await checkAim(i, 'fault', 42)
        await checkAim(i, 'fault-return', -15, 4)
        await seek(page, 0)
      }
      if (i === 9) await checkAim(i, 'restart', 0)
      if (i === 11) {
        await checkAim(i, 'active', 42, 2)
        await page.emulateMedia({ reducedMotion: 'reduce' })
        await settle(page)
        await checkAim(i, 'reduced', 0)
        await page.emulateMedia({ reducedMotion: 'no-preference' })
        await settle(page)
        await checkAim(i, 'restored', 42)
      }
      if (i === 7) assert.ok(luma < initial - 1, JSON.stringify({ luma, initial }))
      if (i === 9) {
        assert.ok(Math.abs(luma - initial) < 0.5, JSON.stringify({ luma, initial }))
        await page.waitForFunction(() => window.fieldInfo().every((v) => v.state === 'closed'))
      }
    }
    await branchProbe(page, dir, off, bursts, seek)
    await page.keyboard.press('n')
    await page.waitForFunction(() => document.title.includes('Solace'), undefined, { timeout: 90000 })
    assert.equal(await item('health').getAttribute('aria-valuenow'), '1')
    await page.waitForFunction(() => window.fieldInfo().every((v) => v.state === 'closed'))
    await bursts.absent()
    await page.evaluate(() => window.dispatchEvent(new Event('pagehide')))
    await bursts.absent()
    assert.equal(await page.locator('canvas.game-ui').count(), 0)
    assert.equal(await item('fire').count(), 0)
    assert.deepEqual(errors, [])
  } catch (error) {
    console.error(errors, await page.locator('#error').textContent(), report.at(-1))
    await page.screenshot({ path: dir + '/failure.png' })
    throw error
  } finally {
    await bursts.save()
    await writeFile(dir + '/angles.json', JSON.stringify(angles, null, 2))
    await writeFile(dir + '/play.json', JSON.stringify(report, null, 2))
  }
}
if (process.env.ASAR) {
  const app = await launch([
    process.env.ASAR,
    '--player',
    '--paused',
    '--world=01-boreal.json',
    '--ui=impact',
    ...(off ? ['--vfx=off'] : []),
  ])
  try {
    await probe(await app.firstWindow(), async () => {})
  } finally {
    await app.close()
  }
} else
  await browserTest(async (browser, url) => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
    try {
      await probe(page, () =>
        page.goto(
          url +
            '/examples/studio/player.html?world=01-boreal.json&paused=1&ui=impact' +
            (off ? '&vfx=off' : '') +
            (process.env.GL ? '&gl' : ''),
        ),
      )
    } finally {
      await page.close()
    }
  })
console.log(
  'PASS',
  report.length,
  'real inputs checked against headless state, pixels, flash and Web Audio signals',
  angles.length,
  'reticle directions measured, maximum error',
  Math.max(...angles.map((a) => a.delta)),
  'degrees',
)
