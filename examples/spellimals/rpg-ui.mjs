import { blockedControls, sizes } from './rpg-layout.mjs'
import { offline } from '../../scripts/offline-play.mjs'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'

process.env.GAME_HTML ??= fileURLToPath(
  new URL('../../artifacts/spellimals/SpellimalsRPG.html', import.meta.url),
)
// Emulate standard pad button edges on the browser's input API only.
const s = await offline('SpellimalsRPG', {
  hasTouch: true,
  reducedMotion: 'reduce',
  init: () => {
    const pad = { axes: [0, 0, 0, 0], buttons: Array.from({ length: 16 }, () => ({ pressed: false })) }
    Object.defineProperty(navigator, 'getGamepads', { value: () => [pad] })
  },
})
const p = () => s.page
const screen = () => p().locator('#rpg').getAttribute('data-screen')
async function ready() {
  await p().waitForFunction(() => document.querySelector('#rpg:not([aria-busy=true]) button'), null, {
    polling: 20,
  })
}
async function pad(i) {
  await p().evaluate((i) => {
    const b = navigator.getGamepads()[0].buttons[i]
    b.pressed = true
    window.playback.step(20)
    b.pressed = false
    window.playback.step(20)
  }, i)
  s.log({ pad: i })
  await ready()
}
async function click(...buttons) {
  for (const id of buttons) {
    const selector = '[data-go="' + id + '"]'
    await p()
      .locator(selector)
      .evaluate((el) => el.scrollIntoView({ block: 'center' }))
    await s.click(selector, true)
    await ready()
  }
}
const issues = []
async function inspect(tag) {
  await s.advance(40, 2)
  const checks = await blockedControls(p())
  s.log({ screen: tag, blocked: checks })
  await s.capture(tag)
  if (checks.length) issues.push({ tag, checks })
}
async function stickAcrossBoundary() {
  await click('trail', 'walk-exit')
  await s.advance(120, 19)
  await ready()
  assert.match(await p().locator('[data-go="use"]').innerText(), /목장 나들목/)
  const stick = await p().locator('.r-stick').boundingBox()
  const point = { x: stick.x + stick.width / 2, y: stick.y + stick.height / 2 }
  const touch = (type, touchPoints) => s.cdp.send('Input.dispatchTouchEvent', { type, touchPoints })
  await touch('touchStart', [point])
  await touch('touchMove', [{ ...point, y: point.y + 45 }])
  for (let i = 0; i < 5; i++) {
    await s.advance(120, 4)
    await ready()
  }
  await touch('touchEnd', [])
  assert.equal(await p().locator('.mini-map span').innerText(), '강변')
  const pin = p().locator('.mini-map .r-you')
  const stopped = await pin.getAttribute('transform')
  assert.ok(Number(stopped.match(/translate\([^ ]+ ([^)]+)/)[1]) > 2, stopped)
  await s.advance(120, 4)
  assert.equal(await pin.getAttribute('transform'), stopped)
  await inspect('touch-crossing')
}
async function rightClickWalk() {
  const marker = p().locator('[data-go="marker"]')
  const use = p().locator('[data-go="use"]')
  const start = await marker.boundingBox()
  const menu = await p().evaluateHandle(() => {
    let seen
    window.addEventListener('contextmenu', (e) => (seen = e), { capture: true, once: true })
    return () => seen?.button === 2 && seen.defaultPrevented
  })
  await p().mouse.click(470, 570, { button: 'right' })
  assert.ok(await menu.evaluate((suppressed) => suppressed()), 'right click opened the browser menu')
  await menu.dispose()
  await s.advance(100, 2)
  const aim = await marker.boundingBox()
  assert.ok(aim.x > start.x + 8, 'walking west moves the bell marker east')
  assert.equal(await use.innerText(), '멈추기')
  await p().mouse.click(aim.x + aim.width / 2, aim.y + aim.height / 2, { button: 'right' })
  await s.advance(100, 10)
  assert.equal(await screen(), 'Field')
  assert.match(await use.innerText(), /목장 종/)
  await s.press('Tab')
  await p().mouse.click(1020, 510, { button: 'right' })
  await s.advance(100, 2)
  assert.equal(await screen(), 'Journal')
  await s.press('Escape')
  await s.advance(100, 5)
  assert.equal(await screen(), 'Field')
  assert.match(await use.innerText(), /목장 종/)
  const flower = p().locator('[data-go="point-bloom-farm"]')
  const before = await flower.boundingBox()
  await p().mouse.move(310, 370)
  await p().mouse.down()
  await p().mouse.move(571, 370, { steps: 4 })
  await p().mouse.up()
  await p().mouse.wheel(0, -175)
  await s.advance(100, 3)
  const turned = await flower.boundingBox()
  assert.ok(turned.x > before.x + 300, 'left drag still orbits the field')
  await p().mouse.click(715, 430, { button: 'right' })
  await s.advance(100, 5)
  const after = await flower.boundingBox()
  assert.ok(Math.abs(turned.x - after.x - 75) < 2, 'rotated and zoomed ground pick lands at mouse x')
  await s.press('r')
  s.log({ rightClick: 'grass, retarget, no interaction, journal held, orbit and zoom' })
  await click('pause', 'title', 'continue')
  await s.advance(100)
}
try {
  await s.open()
  await ready()
  await inspect('desktop-title')
  await s.press('Enter')
  assert.equal(await screen(), 'Slots')
  await s.press('Enter')
  await s.press('Enter')
  await ready()
  assert.equal(await screen(), 'Field')
  await s.advance(100)
  await rightClickWalk()
  await s.press('Tab')
  await pad(0)
  assert.equal(await screen(), 'Quest')
  await pad(1)
  assert.equal(await screen(), 'Journal')
  await pad(1)
  assert.equal(await screen(), 'Field')
  await pad(8)
  await pad(13)
  await pad(0)
  assert.equal(await screen(), 'Team')
  await pad(1)
  await pad(1)
  await click('pause', 'audio', 'large', 'back')
  await click('trail', 'walk-sodam')
  await s.advance(100, 8)
  await click('use')
  await inspect('ranch-options')
  await click('accept-Q01')
  for (const [width, height] of sizes) {
    await p().setViewportSize({ width, height })
    await s.advance(100, 2)
    await inspect(width + '-field')
    await s.press('m')
    await inspect(width + '-map')
    const hiddenDens = await p()
      .locator('[data-den]')
      .evaluateAll((animals) =>
        animals
          .filter((animal) => {
            const at = animal.getBoundingClientRect()
            return (
              document.elementFromPoint(at.x + at.width / 2, at.y + at.height / 2)?.className !==
              'r-atlas'
            )
          })
          .map((a) => a.dataset.den),
      )
    assert.deepEqual(hiddenDens, [])
    await s.press('Escape')
    await click('book')
    await inspect(width + '-journal')
    await click('party')
    await inspect(width + '-party')
    await click('choose-0', 'cell-BL', 'reset', 'back', 'back')
    await click('pause')
    await inspect(width + '-settings')
    await click('title')
    await inspect(width + '-title')
    await click('continue')
    await s.advance(100)
  }
  await stickAcrossBoundary()
  assert.deepEqual(issues, [])
  console.log('Chromium keyboard, simulated standard gamepad, touch and layout checks passed')
} finally {
  console.log(JSON.stringify(issues))
  await s.close()
}
