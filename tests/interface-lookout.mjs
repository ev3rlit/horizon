// Run after the package, CLI and lookout builds. The second page exposes its owner only in this test.
import assert from 'node:assert/strict'
import { fork } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, writeFileSync } from 'node:fs'
import { build } from 'esbuild'
import { chromium } from 'playwright'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
const executablePath =
  process.env.CHROMIUM_PATH ??
  (existsSync(chromium.executablePath())
    ? chromium.executablePath()
    : '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome')
const browser = await chromium.launch({
  executablePath,
  headless: true,
  chromiumSandbox: true,
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
})
const out = resolve('artifacts/interface-lookout')
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' })
page.setDefaultTimeout(20000)
page.setDefaultNavigationTimeout(90000)
const errors = []
page.on('pageerror', (e) => {
  errors.push(e.message)
  console.error(e)
})
const click = (id) => page.locator('#' + id).click()
const count = (selector) => page.locator(selector).count()
const content = (id) => page.locator('#' + id).innerText()
const shot = (name) =>
  page.screenshot({ path: resolve(out, name + '.png'), fullPage: true, timeout: 60000 })
const record = { chrome: browser.version(), observations: [] }

async function inspect(id) {
  // The CLI child cannot access the owner. Its read travels through the very same authenticated
  // endpoint used by the game, with a round trip through Playwright instead of an in-process call.
  const child = fork(
    resolve('artifacts/cli/dist/everlight.mjs'),
    ['inspect', 'interface', id, '--read-only', '--json'],
    { silent: true, execArgv: [] },
  )
  const end = once(child, 'close')
  const message = once(child, 'message')
  child.stdin.end()
  let stdout = '',
    stderr = ''
  child.stdout.on('data', (bytes) => (stdout += bytes))
  child.stderr.on('data', (bytes) => (stderr += bytes))
  const timeout = setTimeout(() => child.kill(), 30000)
  try {
    const [query] = await Promise.race([
      message,
      end.then(() => {
        throw Error('missing CLI read ' + stderr)
      }),
    ])
    child.send(await page.evaluate((request) => window.fixture.terminal.prepare(request)(), query))
    const [code] = await end
    assert.equal(stderr, '')
    const reply = JSON.parse(stdout)
    assert.equal(code, reply.ok ? 0 : 1)
    return reply
  } finally {
    clearTimeout(timeout)
    if (child.exitCode === null) child.kill()
  }
}

async function compare(hp, visible) {
  const data = await page.evaluate(() =>
    ['#health', '#roster [data-slot="0"]', '.marker[data-slot="0"]'].map((q) => {
      const el = document.querySelector(q)
      return el ? { ...el.dataset, text: el.innerText } : null
    }),
  )
  const { id, target, basis } = data[0]
  assert.equal(target, 'Scout')
  assert.ok(basis && id)
  const cli = await inspect(id)
  assert.equal(cli.ok, true)
  assert.equal(cli.value.condition, hp >= 80)
  assert.equal(cli.value.values.mana, 1)
  assert.equal(cli.value.values.potions, hp === 50 ? 1 : 0)
  const view = cli.value
  assert.deepEqual(
    [view.id, view.target, view.basis, view.values.hp, view.values.maxHp],
    [id, target, basis, hp, 100],
  )
  assert.equal(await count('.marker'), visible ? 3 : 0)
  assert.equal(!!data[2], visible)
  for (const item of data.filter(Boolean)) {
    assert.deepEqual([item.id, item.target, item.basis], [id, target, basis])
    assert.match(item.text, new RegExp(String(hp) + '( / 100|%)'))
  }
  record.observations.push({
    hp,
    visible,
    commit: view.commit,
    values: view.values,
    condition: view.condition,
  })
  return { id, basis }
}

try {
  // Smoke the actual offline bundle. Check the portable consumer again with private examiner instrumentation.
  await page.goto(pathToFileURL(resolve(out, 'index.html')).href)
  assert.equal(await count('.marker'), 3)
  assert.equal(await page.evaluate(() => typeof window.fixture), 'undefined')
  await shot('desktop')
  console.log('Offline bundle rendered')
  const host = await build({
    write: false,
    bundle: true,
    minify: true,
    platform: 'browser',
    target: 'es2023',
    stdin: {
      contents: `import { openLookout } from './examples/interface-intent/lookout-owner.ts'
      const owner=window.fixture=openLookout()
      const close=EverlightLookout.mountLookout(owner.client)
      addEventListener('pagehide',()=>{close();owner.close()},{once:true})`,
      resolveDir: process.cwd(),
    },
  })
  await page.route('http://localhost/**', (route) => {
    const name = new URL(route.request().url()).pathname.slice(1)
    if (name === 'example.js')
      return route.fulfill({ contentType: 'text/javascript', body: host.outputFiles[0].text })
    if (!['index.html', 'consumer.js', 'lookout.css'].includes(name)) return route.abort()
    return route.fulfill({ path: resolve(out, name) })
  })
  await page.goto('http://localhost/index.html')
  console.log('Checking the live player against the CLI')
  const initial = await compare(50, true)
  assert.match(await content('rows'), /80%[\s\S]*마나 소비 금지[\s\S]*90%/)
  const marker = await page.locator('.marker[data-slot="1"]').elementHandle()
  await marker.click()
  assert.equal(await content('name'), '파인')
  await page.locator('#roster [data-slot="0"]').click()
  const stale = await page.locator('.marker[data-slot="1"]').elementHandle()
  const box = await stale.boundingBox()
  await click('turn')
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
  await stale.evaluate((button) => button.click())
  assert.equal(await content('name'), '정찰병')
  assert.deepEqual(await compare(50, false), initial)
  await click('turn')
  console.log('Camera and marker input verified')
  await click('sort')
  await page.getByRole('button', { name: '동의하고 물약 사용' }).focus()
  assert.equal(await page.getByRole('progressbar', { name: '현재 체력' }).evaluate((e) => e.value), 0.5)
  await page.keyboard.press('v')
  assert.equal(await page.evaluate(() => document.activeElement.id), 'use')
  const meter = page.getByRole('meter', { name: '현재 체력' })
  assert.equal(await meter.getAttribute('aria-valuenow'), '50')
  assert.equal(await meter.getAttribute('aria-valuemax'), '100')
  await click('save')
  const saved = await page.evaluate(() => localStorage.getItem('everlight.lookout.v1'))
  assert.deepEqual(JSON.parse(saved), {
    version: 1,
    panel: 'comparison',
    widget: 'number',
    reverse: true,
    behind: false,
    muted: true,
    reducedMotion: true,
  })
  await click('sort')
  await click('variant')
  await click('restore')
  assert.equal(await meter.count(), 1)
  assert.equal(await page.locator('.candidate').first().getAttribute('data-method'), 'spell')
  assert.equal(await page.evaluate(() => window.fixture.mission.simulations()), 2)
  await page.evaluate(() => {
    window.ack = { caption: 0, announce: 0, sound: 0, flash: 0 }
    for (const id of ['caption', 'announce']) {
      new MutationObserver((records) => (window.ack[id] += records.length)).observe(
        document.getElementById(id),
        { childList: true },
      )
    }
    for (const [target, method, counter] of [
      [AudioContext.prototype, 'createOscillator', 'sound'],
      [Element.prototype, 'animate', 'flash'],
    ]) {
      const run = target[method]
      target[method] = function (...args) {
        window.ack[counter]++
        return run.apply(this, args)
      }
    }
  })
  await page.getByRole('button', { name: '동의하고 물약 사용' }).focus()
  await page.keyboard.down('Enter')
  await page.keyboard.down('Enter')
  await page.keyboard.up('Enter')
  await page.getByRole('button', { name: '물약 사용 완료', disabled: true }).waitFor()
  const applied = await compare(80, true)
  assert.notEqual(initial.basis, applied.basis)
  assert.equal(initial.id, applied.id)
  assert.equal(await meter.getAttribute('aria-valuenow'), '80')
  await click('sort')
  await click('restore')
  await page.locator('#use').evaluate((e) => e.click())
  assert.match(await content('caption'), /회복 완료/)
  assert.equal(await content('announce'), await content('caption'))
  assert.equal(await page.locator('#announce').getAttribute('aria-live'), 'polite')
  record.receipts = await page.evaluate(() => window.ack)
  assert.deepEqual(record.receipts, { caption: 1, announce: 1, sound: 0, flash: 0 })
  assert.equal(
    await page.evaluate(() =>
      window.fixture.client.execute(window.fixture.client.read(false).comparison.basis),
    ),
    false,
  )
  record.action = await page.evaluate(() => {
    const mission = window.fixture.mission,
      { spent, requests } = mission.host.read()
    return { spent, requests, events: mission.state().events, simulations: mission.simulations() }
  })
  assert.deepEqual(record.action, {
    spent: { potions: 1, mana: 0 },
    requests: 1,
    events: ['consumed', 'healed'],
    simulations: 2,
  })
  console.log('Delegated action and receipts verified')
  await shot('applied')
  await click('role')
  await click('restore')
  assert.equal(await page.evaluate((b) => window.fixture.client.execute(b), initial.basis), false)
  assert.equal((await inspect(initial.id)).ok, false)
  assert.equal(await count('.marker'), 2)
  assert.deepEqual(await page.locator('#roster b').allTextContents(), ['10 / 100', '100 / 100'])
  assert.equal(await count('[data-slot="0"],.candidate'), 0)
  assert.equal(await page.locator('#review').isHidden(), true)
  assert.equal(await page.locator('#use').isDisabled(), true)
  assert.equal(await page.evaluate(() => document.body.textContent.includes('물약')), false)
  assert.equal(await page.evaluate((id) => document.body.innerHTML.includes(id), initial.id), false)
  record.observer = await content('summary')
  assert.match(record.observer, /정찰대 2명.*20% 미만 1명/)
  console.log('Previous audience cleared')
  await shot('observer')
  await page.evaluate(
    (data) =>
      localStorage.setItem(
        'everlight.lookout.v1',
        JSON.stringify({ ...JSON.parse(data), subject: 'Ada' }),
      ),
    saved,
  )
  await click('restore')
  assert.match(await content('notice'), /읽을 수 없습니다/)
  assert.equal(await count('.marker'), 2)
  await page.evaluate((data) => localStorage.setItem('everlight.lookout.v1', data), saved)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.reload()
  await click('restore')
  assert.equal(await meter.getAttribute('aria-valuenow'), '50')
  assert.equal(await page.locator('.candidate').first().getAttribute('data-method'), 'spell')
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
  const positions = await page.locator('.marker').evaluateAll((elements) =>
    elements.map((el) => {
      const { x, y, width, height } = el.getBoundingClientRect()
      return document.elementFromPoint(x + width / 2, y + height / 2).closest('button') === el
    }),
  )
  assert.deepEqual(positions, [true, true, true])
  await shot('mobile')
  await click('role')
  await click('restore')
  assert.equal(await count('[data-slot="0"]'), 0)
  assert.equal(await page.evaluate(() => window.fixture.mission.host.read().requests), 0)
  assert.deepEqual(errors, [])
  writeFileSync(resolve(out, 'verification.json'), JSON.stringify(record, null, 2) + '\n')
  console.log(JSON.stringify(record))
} finally {
  await browser.close()
}
