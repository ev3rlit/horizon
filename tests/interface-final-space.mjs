// Run after scripts/interface-intent/lookout.mjs. Use only the distributed page and Chrome's
// accessibility tree. No replacement host, exposed owner, or calls to game APIs.
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright'

const browser = await chromium.launch({
  executablePath:
    process.env.CHROMIUM_PATH ??
    (existsSync(chromium.executablePath())
      ? chromium.executablePath()
      : '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'),
  headless: true,
  chromiumSandbox: true,
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
})
const report = { chrome: browser.version(), errors: [] }
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' })
  page.setDefaultTimeout(30000)
  page.on('pageerror', (error) => report.errors.push(error.message))
  await page.goto(
    pathToFileURL(resolve(process.argv[2] ?? 'artifacts/interface-lookout/index.html')).href,
  )
  const ax = await page.context().newCDPSession(page)
  const nodes = async () =>
    (await ax.send('Accessibility.getFullAXTree')).nodes.filter((n) => !n.ignored)
  const prop = (n, key) => n.properties.find((p) => p.name === key)?.value.value
  async function health(role, value, max) {
    const matches = (await nodes()).filter((n) => n.role.value === role && n.name?.value === '현재 체력')
    assert.equal(matches.length, 1)
    const [node] = matches
    assert.deepEqual([node.value.value, prop(node, 'valuemin'), prop(node, 'valuemax')], [value, 0, max])
    return [role, value, max]
  }
  const press = (key) => page.keyboard.press(key)
  const focused = () =>
    page.evaluate(
      () => document.activeElement.getAttribute('aria-label') ?? document.activeElement.tagName,
    )
  const pine = '파인 위치, 체력 10'
  const scout = '정찰병 위치, 체력 50'
  const marker = (name) => page.getByRole('button', { name, exact: true })
  const heading = () => page.locator('#name').innerText()
  const settle = () =>
    page.evaluate(
      () =>
        new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
    )
  async function tabTo(name) {
    for (let i = 0; i < 20; i++) {
      if ((await focused()) === name) return
      await press('Tab')
    }
    assert.fail('Tab did not reach ' + name)
  }
  await marker(pine).waitFor()
  await settle()
  report.initial = await health('progressbar', 0.5, 1)
  await tabTo(pine)
  await press('v')
  report.toggled = await health('meter', 50, 100)
  report.focusAfterV = await focused()
  await press('Enter')
  report.selectedAfterEnter = await heading()
  assert.deepEqual([report.focusAfterV, report.selectedAfterEnter], [pine, '파인'])
  await health('meter', 10, 100)
  await tabTo(scout)
  await page.setViewportSize({ width: 960, height: 800 })
  await settle()
  report.focusAfterResize = await focused()
  assert.equal(report.focusAfterResize, scout)
  assert.ok((await nodes()).some((n) => n.name?.value === scout && prop(n, 'focused')))
  await press('Space')
  assert.equal(await heading(), '정찰병')
  await health('meter', 50, 100)

  // Trigger the change without giving focus to the control that initiates it. A removed marker
  // must lose keyboard focus, and the detached element must no longer be a valid input.
  async function invalidate(name, trigger, selected) {
    await tabTo(name)
    const old = await marker(name).elementHandle()
    await page.locator(trigger).evaluate((element) => element.click())
    assert.equal(await marker(name).count(), 0)
    assert.notEqual(await focused(), name)
    await old.evaluate((element) => element.click())
    await press('Enter')
    assert.equal(await heading(), selected)
    await old.dispose()
  }
  await invalidate(pine, '#turn', '정찰병')
  report.behind = await page.locator('.marker').count()
  assert.equal(report.behind, 0)
  await health('meter', 50, 100)
  await page.locator('#turn').click()
  await page.locator('#save').click()
  await marker('동의하고 물약 사용').press('Space')
  await marker('물약 사용 완료').waitFor()
  report.applied = await health('meter', 80, 100)
  assert.equal(await marker('물약 사용 완료').isDisabled(), true)
  assert.match(await page.locator('#constraints').innerText(), /물약 0병 남음.*마나 1.*사용 1병/)
  const caption = await page.locator('#caption').innerText()
  assert.match(caption, /회복 완료/)
  assert.equal(await page.locator('#announce').textContent(), caption)
  assert.ok((await nodes()).some((n) => n.role.value === 'status' && prop(n, 'live') === 'polite'))
  await invalidate('정찰병 위치, 체력 80', '#role', '파인')
  await page.locator('#restore').click()
  report.observer = await health('meter', 10, 100)
  const tree = (await nodes()).map((n) => n.name?.value).join(' ')
  assert.doesNotMatch(tree, /정찰병|회복 완료|물약|마나|마법/)
  assert.match(tree, /정찰대 2명.*20% 미만 1명/)
  assert.equal(await page.locator('.marker').count(), 2)
  assert.deepEqual(report.errors, [])
} finally {
  console.log(JSON.stringify(report))
  await browser.close()
}
