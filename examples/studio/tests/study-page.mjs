import { chromium } from 'playwright'
import { resolve } from 'node:path'
import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { studies, variants } from '../scripts/studies.mjs'
import { parseWorld } from 'everlight-engine/core'

const out = resolve(process.env.OUT ?? 'artifacts/study')
const html = await readFile(out + '/everlight-terrain-study.ko.html', 'utf8')
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH,
  chromiumSandbox: true,
  ignoreDefaultArgs: ['--enable-unsafe-swiftshader'],
  args: ['--disable-gpu'],
})
try {
  const page = await browser.newPage({ offline: true, viewport: { width: 1440, height: 950 } })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text().slice(0, 256))
  })
  await page.route(/^https?:/, (route) => {
    errors.push(route.request().url())
    return route.abort()
  })
  await page.evaluate(() => {
    location.hash = 'layers'
  })
  await page.setContent(html, { waitUntil: 'domcontentloaded', timeout: 60000 })
  assert.deepEqual(errors, [])
  const el = (id) => page.locator('#' + id)
  const nav = page.locator('nav button')
  assert.equal(await nav.count(), studies.length)
  assert.equal(await el('key').innerText(), 'terrain.strata.strength')
  await el('next').click()
  assert.ok(page.url().endsWith('#snow'))
  await el('next').click()
  assert.ok(page.url().endsWith('#shore'))
  await el('next').click()
  assert.ok(page.url().endsWith('#moss'))
  await el('prev').click()
  assert.ok(page.url().endsWith('#shore'))
  const fit = async () =>
    assert.ok(
      await page.evaluate(
        () =>
          document.documentElement.scrollWidth <= innerWidth &&
          [...document.querySelectorAll('nav span')].every((n) => n.scrollWidth <= n.clientWidth),
      ),
    )
  const screenshot = async (name) => {
    await fit()
    await page.evaluate(() => window.scrollTo(0, 0))
    await page.screenshot({ path: out + '/' + name + '.png', fullPage: true })
  }
  for (const [i, study] of studies.entries()) {
    await nav.nth(i).click()
    assert.equal(await nav.nth(i).getAttribute('aria-current'), 'true')
    assert.equal(await el('key').innerText(), study.property)
    assert.ok(page.url().endsWith('#' + study.id))
    assert.equal(await el('serial').innerText(), study.reference.toUpperCase())
    assert.match(
      await el('original').getAttribute('href'),
      /^https:\/\/commons.wikimedia.org\/wiki\/File:/,
    )
    assert.match(await el('license').getAttribute('href'), /^https:\/\/creativecommons.org\//)
    await page.evaluate(() =>
      Promise.all([...document.images].filter((i) => i.src).map((i) => i.decode())),
    )
    const src = await readFile('examples/studio/worlds/' + study.world + '.json', 'utf8')
    const { frame, a, b } = variants(src, study)
    assert.ok((await el('lens').innerText()).includes('#' + frame + ' '))
    for (const [side, doc] of [
      ['a', a],
      ['b', b],
    ]) {
      const [dl] = await Promise.all([page.waitForEvent('download'), el('save-' + side).click()])
      const name = 'Everlight-' + study.id + '-' + side + '.json'
      assert.equal(dl.suggestedFilename(), name)
      const json = await readFile(await dl.path(), 'utf8')
      assert.deepEqual(JSON.parse(json), doc)
      parseWorld(json)
      const cmd = await el('command').innerText()
      assert.ok(cmd.includes('--open=./' + name))
      assert.ok(cmd.includes(study.bookmark ? '--bookmark=' + study.bookmark : '--frame=' + frame))
      await dl.delete()
    }
    await fit()
    if (i === 0 || study.id === 'layers') await screenshot('study-' + study.id)
    const geometry = () =>
      page.evaluate(() => {
        const box = (id) => document.getElementById(id).getBoundingClientRect()
        const before = box('before'),
          after = box('after'),
          stage = box('stage')
        return {
          aligned:
            before.x === after.x &&
            before.y === after.y &&
            before.width === after.width &&
            before.height === after.height,
          filled:
            before.left <= stage.left + 0.5 &&
            before.right >= stage.right - 0.5 &&
            before.top <= stage.top + 0.5 &&
            before.bottom >= stage.bottom - 0.5,
          scale: Math.round((100 * before.width) / stage.width) / 100,
          clip: getComputedStyle(document.querySelector('.wipe')).clipPath !== 'none',
        }
      })
    const expected = { aligned: true, filled: true, scale: 1, clip: true }
    assert.deepEqual(await geometry(), expected)
    await page.keyboard.press('z')
    assert.deepEqual(await geometry(), { ...expected, scale: 4 })
    if (study.id === 'shore') await screenshot('study-shore')
    await el('detail').click()
    assert.deepEqual(await geometry(), expected)
  }
  await el('reveal').dblclick({ position: { x: 25, y: 30 } })
  assert.equal(await el('detail').getAttribute('aria-pressed'), 'true')
  assert.equal(await el('reveal').inputValue(), '50')
  await page.keyboard.press('3')
  assert.equal(await el('detail').getAttribute('aria-pressed'), 'false')
  await el('zoom').click()
  await el('image').evaluate((img) => img.decode())
  assert.ok(await el('large').isVisible())
  await page.keyboard.press('2')
  assert.ok(page.url().endsWith('#veil'))
  await page.keyboard.press('Escape')
  await el('credits').click()
  assert.equal(await page.locator('#authors a').count(), studies.length * 2)
  const notices = await el('notice').innerText()
  assert.ok(notices.includes('Copernicus WorldDEM-30') && notices.includes('Poly Haven'))
  await page.keyboard.press('Escape')
  for (const [key, value] of [
    ['a', '100'],
    ['b', '0'],
    ['d', '43'],
  ]) {
    await page.keyboard.press(key)
    assert.equal(await el('reveal').inputValue(), value)
    assert.equal(await el('seam').isVisible(), key === 'd')
  }
  await el('reveal').fill('66')
  assert.equal(await el('stage').evaluate((n) => n.style.getPropertyValue('--cut')), '66%')
  await el('split').click()
  for (const [width, height] of [
    [1152, 750],
    [390, 812],
  ]) {
    await page.setViewportSize({ width, height })
    for (const [i, study] of studies.entries()) {
      await page.keyboard.press(String(i + 1))
      await fit()
      if (study.id === 'grass') await screenshot('study-' + width)
    }
  }
  assert.deepEqual(errors, [])
  console.log(
    'Offline pairs',
    studies.length,
    '· exported and validated',
    studies.length * 2,
    'worlds · 3 viewport sizes',
  )
} finally {
  await browser.close()
}
