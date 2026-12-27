// Run against the standalone HTML after npm --prefix examples/spellimals run build.
// With --spec and --bundle, the smoke test starts a separate frozen Python process.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createInterface as readline } from 'node:readline/promises'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { servePlay, settings } from './proxy.mjs'
import { serve } from './server.mjs'
import { take } from './host.ts'
import { space } from './task.ts'
import { manifest } from './spec.ts'
import { verifyFinal } from './record.ts'

const opts = settings()
let browser, policy, host, web
const errors = []
const summary = {}
const temp = process.env.SPELLIMALS_CAPTURE
async function play(context) {
  const page = await context.newPage()
  page.on('pageerror', (e) => errors.push(e.message))
  page.setDefaultTimeout(15000)
  const get = (selector) => page.locator(selector)
  const click = (selector) => get(selector).click()
  const study = (name) => `[data-study="${name}"]`
  const saved = () => page.evaluate(() => JSON.parse(localStorage.getItem('spellimals.learning.v1')))
  const count = async () => JSON.parse((await saved()).session).log.turns.length
  const ready = () => page.waitForSelector('#game:not([inert])')
  const result = async () => {
    await click('[data-action=finish]')
    await get('#rewards').waitFor({ state: 'visible' })
  }
  const preview = async () => (await saved()).trail.preview
  const hasPolicy = () =>
    page.waitForFunction(() =>
      document.querySelector('[data-study=model] small')?.textContent.includes('미리 보기'),
    )
  const restart = async () => {
    await click('#rewards [data-action=settings]')
    await click('#newGame button[type=submit]')
    await click('#confirm')
    await click('#start')
    await result()
    assert.equal(await count(), 0)
  }
  const model = study('model')
  await page.goto(web.origin + '/?learning=play')
  await ready()
  await page.evaluate(() => localStorage.setItem('spellimals.v1.journey', 'untouched'))
  await click('#start')
  await result()
  assert.equal(JSON.parse((await saved()).session).frame, 1662)
  const prior = await saved()
  if (opts.policy) {
    const reply = page.waitForResponse((r) => r.url().endsWith('/learning/recommend'))
    await click(model)
    const r = await reply
    assert.equal(r.status(), 200)
    const input = r.request().postDataJSON()
    const answer = await r.json()
    assert.deepEqual(Object.keys(input).sort(), [
      'bundleId',
      'mask',
      'observation',
      'requestId',
      'specSha256',
      'task',
    ])
    assert.equal(input.observation.length, 1694)
    assert.equal(input.mask.length, 42)
    assert.equal(input.mask[answer.action], true)
    assert.equal(answer.bundleId, input.bundleId)
    await hasPolicy()
    assert.deepEqual(await saved(), prior)
    if (temp) await page.screenshot({ path: temp + '-policy.png' })
    await click(model)
    assert.equal((await preview()).action, answer.action)
    await click(study('cancel'))
    await click(study('compare'))
    await get('.fork').waitFor()
    summary.live = {
      action: answer.action,
      bundle: answer.bundleId,
      comparison: await get('.fork').innerText(),
    }
    assert.equal(await count(), 0)
    await click(model)
    await hasPolicy()
    await click(model)
    if (answer.action === 0) await click(study('auto'))
    else await click('[data-target="' + (answer.action % 7 === 1 ? 1 : 0) + '"]')
    await click('#apply')
    const [edited] = (await saved()).trail.steps
    assert.equal(edited.recommendation.bundleId, answer.bundleId)
    assert.equal(edited.edited, true)
    assert.notEqual(edited.action, answer.action)
    summary.live.edited = edited.action
    await result()
    await restart()
  } else {
    await click(model)
    await get('.studyProgress')
      .filter({ hasText: /다시 요청/ })
      .waitFor()
  }
  // Stale web assets cannot opt into a newer host contract by echoing its version.
  const specSha256 = manifest().spec_sha256
  assert.equal(await get('html').getAttribute('data-draft-spec'), specSha256)
  await page.route(
    '**/learning/model',
    (r) =>
      r.fulfill({ json: { task: space.task, specSha256: '0'.repeat(64), bundleId: 'b'.repeat(64) } }),
    { times: 1 },
  )
  await click(study('suggest'))
  await get('.studyProgress').filter({ hasText: '다시 요청' }).waitFor()
  assert.equal(await count(), 0)
  // Corrupt or delay only individual responses at the browser boundary.
  await page.route('**/learning/model', (r) =>
    r.fulfill({ json: { task: space.task, specSha256, bundleId: 'b'.repeat(64) } }),
  )
  let reply,
    wait,
    calls = 0
  await page.route('**/learning/recommend', async (route) => {
    const { requestId, task, bundleId, specSha256 } = route.request().postDataJSON()
    const payload = reply
    calls++
    await wait
    if (payload === 'offline') return route.abort()
    await route.fulfill({ json: { requestId, task, bundleId, specSha256, ...payload } }).catch(() => {})
  })
  async function ask(value) {
    reply = value
    const received = page.waitForRequest((r) => r.url().endsWith('/learning/recommend'))
    await click(study('suggest'))
    await received
  }
  await click('[data-card=split]')
  await click('[data-target="1"]')
  assert.equal((await preview()).action, 9)
  for (const invalid of [{}, { action: 1 }, { action: 8, requestId: 'old' }, 'offline']) {
    await ask(invalid)
    await get('.studyProgress').filter({ hasText: '다시 요청' }).waitFor()
    assert.equal((await preview()).action, 9)
  }
  let unlock
  const delay = () => {
    wait = new Promise((resolve) => {
      unlock = resolve
    })
  }
  delay()
  await ask({ action: 8 })
  await click('[data-card=pact-grand]')
  unlock()
  wait = undefined
  await page.waitForTimeout(130)
  assert.equal((await preview()).card, 'pact-grand')
  assert.equal((await preview()).action, undefined)
  assert.ok(await get('#apply').isDisabled())
  delay()
  await ask({ action: 8 })
  wait = undefined
  await ask({ action: 0 })
  await hasPolicy()
  unlock()
  await click(model)
  assert.equal((await preview()).action, 0)
  await click(study('cancel'))
  assert.equal(await preview(), undefined)
  delay()
  await ask({ action: 8 })
  await get('.studyProgress').filter({ hasText: '다시 요청' }).waitFor({ timeout: 4500 })
  unlock()
  wait = undefined
  assert.equal(await count(), 0)
  await ask({ action: 8 })
  await hasPolicy()
  await click(model)
  await click('[data-target="1"]')
  assert.equal((await preview()).action, 9)
  await page.setViewportSize({ width: 390, height: 844 })
  if (temp) await page.screenshot({ path: temp + '-mobile.png' })
  assert.ok(await get('#rewards').evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
  await page.setViewportSize({ width: 1280, height: 800 })
  delay()
  await ask({ action: 0 })
  await page.reload()
  unlock()
  wait = undefined
  await ready()
  assert.equal((await preview()).action, 9)
  assert.equal(await count(), 0)
  await click(study('practice'))
  await get('.fork').waitFor()
  assert.match(await get('.fork').innerText(), /1413틱/)
  assert.match(await get('.fork').innerText(), /1126틱/)
  if (temp) await page.screenshot({ path: temp + '-fork.png' })
  await click(study('cancel'))
  await click(study('auto'))
  await get('#apply').dblclick()
  assert.equal(await count(), 1)
  for (let i = 2; i <= 5; i++) {
    await result()
    if (i < 5) {
      await click(study('auto'))
      await click('#apply')
    }
  }
  assert.equal(await count(), 4)
  assert.equal(await get('#apply').count(), 0)
  const onDownload = page.waitForEvent('download')
  await click(study('download'))
  const download = await onDownload
  const data = JSON.parse(
    await (await download.createReadStream()).toArray().then((b) => Buffer.concat(b).toString('utf8')),
  )
  assert.deepEqual(
    data.steps.map((s) => s.action),
    [8, 2, 0, 1],
  )
  assert.deepEqual(verifyFinal(data), [8, 2, 0, 1])
  assert.equal(data.steps.at(-1).atUs, 114966667)
  await restart()
  delay()
  await ask({ action: 8 })
  await restart()
  unlock()
  assert.equal(await preview(), undefined)
  assert.equal(await count(), 0)
  assert.equal(await page.evaluate(() => localStorage.getItem('spellimals.v1.journey')), 'untouched')
  summary.play = { steps: data.steps.length, outcome: data.verdict, calls }
  await page.close()
}

async function watch(context) {
  const page = await context.newPage()
  page.on('pageerror', (e) => errors.push(e.message))
  const api = host.sessions
  const { session, tokens } = take(api.openSession({ space, slots: ['A', 'B', 'C', 'D'] }))
  const batch = take(
    await api.resetBatch({
      session,
      request: 1,
      rows: tokens.map((token, i) => ({ token, seed: 110000 + i })),
    }),
  )
  let frames = 0
  await page.route('**/learning/snapshot', async (r) => {
    frames++
    await new Promise((resolve) => setTimeout(resolve, 220))
    await r.continue().catch(() => {})
  })
  await page.goto(web.origin + '/?learning=watch')
  await page.waitForSelector('#trainingWatch[data-selected=A]')
  assert.equal(await page.locator('[data-slot]').count(), 4)
  await page.locator('[data-slot=B]').click()
  await page.waitForSelector('#trainingWatch[data-selected=B]')
  if (temp) await page.screenshot({ path: temp + '-watch.png' })
  const different = async (rows, request) =>
    take(
      await api.stepBatch({
        session,
        request,
        rows: rows.map((row) => ({ token: row.token, actions: [row.point.mask.indexOf(true)] })),
      }),
    )
  const first = await different(batch.rows, 2)
  await page.waitForFunction(() => Number(document.querySelector('#trainingWatch').dataset.sequence) > 4)
  await page.close()
  const second = await different(first.rows, 3)
  assert.equal(host.inspect().transitions, 8)
  // Independent serial reference both while watched and after closing the tab.
  const { createLease } = await import('./task.ts')
  for (let i = 0; i < 4; i++) {
    const lease = createLease()
    try {
      const reference = lease.reset(110000 + i)
      const result = lease.step([reference.mask.indexOf(true)])
      assert.deepEqual(first.rows[i].point, result)
      assert.deepEqual(second.rows[i].point, lease.step([result.mask.indexOf(true)]))
    } finally {
      lease.close()
    }
  }
  summary.watch = { frames, checked: 8 }
}

try {
  if (!opts.policy && opts.bundle && opts.spec) {
    policy = spawn(
      process.env.PYTHON || 'python3',
      [
        fileURLToPath(new URL('./python/policy.py', import.meta.url)),
        '--spec',
        opts.spec,
        '--bundle',
        opts.bundle,
        '--port',
        '0',
      ],
      { stdio: ['ignore', 'pipe', 'inherit'] },
    )
    const lines = readline({ input: policy.stdout })
    const { value } = await lines[Symbol.asyncIterator]().next()
    if (!value) throw Error('Policy did not start')
    opts.policy = JSON.parse(value).endpoint
  }
  host = await serve()
  web = await servePlay({ ...opts, spectator: host.spectator })
  browser = await chromium.launch({
    channel: process.env.CHROMIUM_PATH ? undefined : 'chrome',
    executablePath: process.env.CHROMIUM_PATH,
    chromiumSandbox: true,
  })
  const context = await browser.newContext({
    viewport: { width: 1280, height: 800 },
    reducedMotion: 'reduce',
  })
  summary.chrome = browser.version()
  await play(context)
  await watch(context)
  assert.deepEqual(errors, [])
  console.log(JSON.stringify(summary))
} finally {
  if (errors.length) console.error(errors)
  await browser?.close()
  await web?.close()
  await host?.close()
  policy?.kill()
}
