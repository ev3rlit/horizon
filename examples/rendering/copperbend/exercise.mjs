import assert from 'node:assert/strict'
import { join } from 'node:path'
import { writeFile } from 'node:fs/promises'
import { PNG } from 'pngjs'
import { difference as nativeDifference } from '../demos/native/verdict.mjs'
import { output } from './build.mjs'

export function difference(before, after) {
  const a = PNG.sync.read(before),
    b = PNG.sync.read(after)
  // Use the gallery's native-size and non-blank checks. The forest also has
  // a scene-specific limit on pixels with an RGB channel difference over 8.
  const { changed, max: peak, meanAbsolute: mean } = nativeDifference(a, b)
  let strong = 0
  if (peak > 8) {
    for (let i = 0; i < a.data.length; i += 4) {
      for (let c = 0; c < 3; c++) {
        if (Math.abs(a.data[i + c] - b.data[i + c]) <= 8) continue
        strong++
        break
      }
    }
  }
  return { changed, strong, peak, mean }
}

export async function exercise(page, tag) {
  await page.waitForSelector('#copperbend canvas[data-ready]')
  const canvas = page.locator('#copperbend canvas'),
    frame = () => canvas.evaluate((c) => ({ ...c.dataset }))
  const shot = (name) => page.screenshot({ path: join(output, tag + '-' + name + '.png') })
  const scene = async () => {
    // A submitted edit may not have reached the compositor at the time the
    // DOM label changes. Do not advance the suspended simulation to wait.
    await page.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
    )
    return canvas.screenshot({ style: '#copperbend :is(nav,.panel,.pin){visibility:hidden!important}' })
  }
  async function matches(reference, action) {
    const actual = await scene()
    const diff = difference(reference, actual)
    if (diff.changed) {
      const prefix = join(output, tag + '-' + action)
      await writeFile(prefix + '-expected.png', reference)
      await writeFile(prefix + '-actual.png', actual)
      await writeFile(prefix + '-repeat.png', await scene())
      await writeFile(prefix + '-diff.json', JSON.stringify({ diff, state: await frame() }))
    }
    assert.equal(diff.changed, 0, action + ' ' + JSON.stringify(diff))
    return diff
  }
  const wait = async (predicate) => page.waitForFunction(predicate)
  const key = (code) => page.keyboard.press(code)
  const first = await frame()
  await shot('opening')
  const rect = await canvas.boundingBox()
  await page.mouse.click(rect.x + 0.42 * rect.width, rect.y + 0.68 * rect.height)
  await page.locator('.inspector details summary').click()
  const readings = () => page.locator('.readings').innerText()
  const initial = await readings()
  assert.match(initial, /\d+ 그루/)
  assert.match(await page.locator('.inspector pre').innerText(), /export const planting/)
  assert.equal(await page.locator('.live-value code').innerText(), 'planting.density = 1')
  await shot('edit')
  const base = await scene()
  await page.locator('[data-thin]').click()
  await wait(() => document.querySelector('canvas').dataset.density === '0.25')
  const thin = await scene()
  const patch = await frame()
  const reduced = await readings()
  assert.notEqual(reduced, initial)
  assert.equal(await page.locator('.live-value code').innerText(), 'planting.density = 0.25')
  const delta = difference(base, thin)
  assert.ok(delta.strong > 1000, 'Density edit must change the landscape')
  assert.ok(Number(patch.trees) < 0.3 * Number(first.trees))
  await shot('sparse')
  await page.locator('[data-undo]').click()
  await wait(() => document.querySelector('canvas').dataset.density === '1')
  const undo = await matches(base, 'undo')
  assert.equal((await frame()).time, patch.time)
  assert.equal(await readings(), initial)
  await page.locator('[data-redo]').click()
  await wait(() => document.querySelector('canvas').dataset.density === '0.25')
  const redo = await matches(thin, 'redo')
  await page.locator('#cover').press('Home')
  await wait(() => document.querySelector('canvas').dataset.density === '0')
  assert.equal((await frame()).trees, '0')
  await shot('empty')
  await page.locator('#cover').press('End')
  await wait(() => document.querySelector('canvas').dataset.density === '1')
  await matches(base, 'regrow')
  await key('Escape')
  await key('2')
  await wait(() => document.querySelector('canvas').dataset.view === '2')
  await key('g')
  await wait(() => document.querySelector('.traces').textContent.includes('GPU'))
  await shot('profile')
  await key('g')
  await key('Space')
  await wait(() => Number(document.querySelector('canvas').dataset.time) > 0.38)
  await key('Space')
  assert.equal(await page.locator('#copperbend').getAttribute('data-playing'), 'false')
  await key('4')
  await wait(() => document.querySelector('canvas').dataset.view === '4')
  await key('i')
  await shot('second')
  const again = await readings()
  await page.locator('[data-thin]').click()
  await wait(() => document.querySelector('canvas').dataset.density === '0.25')
  await page.locator('[data-undo]').click()
  await wait(() => document.querySelector('canvas').dataset.density === '1')
  assert.equal(await readings(), again)
  await key('Control+Shift+z')
  await wait(() => document.querySelector('canvas').dataset.density === '0.25')
  await key('Control+z')
  await wait(() => document.querySelector('canvas').dataset.density === '1')
  await key('Escape')
  const x = rect.x + rect.width / 2,
    y = rect.y + rect.height / 2
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + 80, y + 30, { steps: 6 })
  await page.mouse.up()
  await wait(() => document.querySelector('canvas').dataset.view === '0')
  assert.equal(await page.locator('.inspector').isVisible(), false)
  await key('r')
  await wait(() => document.querySelector('canvas').dataset.view === '1')
  const restored = await frame()
  assert.equal(restored.trees, first.trees)
  assert.equal(restored.density, '1')
  assert.equal(restored.error, undefined)
  // Change exactly one declaration with the wind and camera frozen.
  await key('5')
  await wait(() => document.querySelector('canvas').dataset.view === '5')
  await key('i')
  await page.locator('input[data-grass]').waitFor({ state: 'visible' })
  const full = await scene()
  const meadow = await frame()
  assert.ok(+meadow.herbs > 0 && +meadow.twigs > 0)
  assert.equal(meadow.detail, 'true')
  assert.equal(meadow.grass, 'true')
  await shot('meadow')
  const changes = {}
  for (const field of ['grass', 'detail', 'surface']) {
    const check = page.locator('input[data-' + field + ']')
    const tick = async (value) =>
      page.waitForFunction(
        ([key, val]) => document.querySelector('canvas').dataset[key] === val,
        [field, String(value)],
      )
    await check.uncheck()
    await tick(false)
    const off = await scene()
    const diff = difference(full, off)
    const edited = await frame()
    assert.equal(await page.locator('input[data-far-grass]').isDisabled(), field === 'grass')
    assert.equal(edited.time, meadow.time)
    assert.equal(edited.trees, meadow.trees)
    assert.equal(edited.herbs, field === 'grass' ? '0' : meadow.herbs)
    assert.equal(edited.twigs, field === 'detail' ? '0' : meadow.twigs)
    assert.equal(edited.buds, field === 'detail' ? '0' : meadow.buds)
    assert.ok(diff.strong > 1000, field + ' alone must be visible ' + JSON.stringify(diff))
    await page.locator('[data-undo]').click()
    await tick(true)
    const undo = await matches(full, field + '-undo')
    await page.locator('[data-redo]').click()
    await tick(false)
    const redo = await matches(off, field + '-redo')
    await check.check()
    await tick(true)
    await matches(full, field + '-restore')
    changes[field] = { diff, undo, redo }
  }
  await key('Escape')
  await key('Space')
  await wait(() => {
    const c = document.querySelector('canvas').dataset
    return c.path === '5' && c.view === '0' && +c.time > 0.42
  })
  await key('Space')
  assert.equal(await page.locator('#copperbend').getAttribute('data-playing'), 'false')
  for (const [path, name] of [
    [6, 'reeds'],
    [7, 'grove'],
  ]) {
    await page.locator('#copperbend [data-action="' + name + '"]').click()
    await page.waitForFunction((n) => document.querySelector('canvas').dataset.view === String(n), path)
    await shot(name)
    assert.equal((await frame()).path, String(path))
  }
  await key('8')
  await wait(() => document.querySelector('canvas').dataset.view === '8')
  await key('i')
  const far = page.locator('input[data-far-grass]')
  await far.waitFor({ state: 'visible' })
  const withFar = await scene()
  const slope = await frame()
  assert.equal(slope.farGrass, 'true')
  assert.ok(+slope.plumes > 0)
  assert.equal(+slope.herbs, +slope.plumes)
  await shot('field')
  const farVisible = () => document.querySelector('canvas').dataset.farGrass === 'true'
  const farHidden = () => document.querySelector('canvas').dataset.farGrass === 'false'
  await far.uncheck()
  await wait(farHidden)
  const without = await scene()
  const edited = await frame()
  assert.equal(edited.plumes, '0')
  assert.equal(edited.herbs, '0')
  assert.equal(edited.time, slope.time)
  assert.equal(edited.trees, slope.trees)
  const grains = difference(withFar, without)
  assert.ok(grains.strong > 1000, 'The distant meadow must remain visible ' + JSON.stringify(grains))
  await page.locator('[data-undo]').click()
  await wait(farVisible)
  const revive = await matches(withFar, 'far-undo')
  await page.locator('[data-redo]').click()
  await wait(farHidden)
  const clear = await matches(without, 'far-redo')
  await far.check()
  await wait(farVisible)
  await matches(withFar, 'far-restore')
  changes.farGrass = { diff: grains, undo: revive, redo: clear }
  await key('Escape')
  await key('Space')
  await wait(() => {
    const c = document.querySelector('canvas').dataset
    return c.path === '8' && c.view === '0' && +c.time > 0.42
  })
  await key('v')
  await wait(farHidden)
  assert.equal(await page.locator('#copperbend').getAttribute('data-playing'), 'false')
  assert.equal(await page.locator('.inspector').isVisible(), false)
  const paused = await frame()
  const hidden = await scene()
  await key('v')
  await wait(farVisible)
  const restoredSlope = await scene()
  assert.equal((await frame()).time, paused.time)
  assert.equal((await frame()).trees, paused.trees)
  const shortcut = difference(hidden, restoredSlope)
  assert.ok(shortcut.strong > 1000)
  await key('Space')
  await page.waitForFunction(
    (time) => +document.querySelector('canvas').dataset.time > time + 0.18,
    +paused.time,
  )
  await key('Space')
  await key('r')
  await wait(() => document.querySelector('canvas').dataset.view === '8')
  await key('1')
  await wait(() => document.querySelector('canvas').dataset.view === '1')
  return {
    first,
    delta,
    undo,
    redo,
    initial,
    reduced,
    again,
    restored,
    meadow,
    slope,
    changes,
    shortcut,
  }
}
