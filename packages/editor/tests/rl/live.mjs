import { painted, section, testId, tile, trainingLayout } from './canvas.mjs'
import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { join, resolve } from 'node:path'
import { mkdirSync, mkdtempSync, readFileSync } from 'node:fs'
import { setTimeout as wait } from 'node:timers/promises'
import { serve } from '../../scripts/rl/server.mjs'
import { closeTrainingWindow } from './desktop-close.mjs'
import { launch } from '../../../../tests/launch.mjs'

const root = resolve(import.meta.dirname, '../../../..')
const parent = join(root, 'artifacts/rl-editor-03')
mkdirSync(parent, { recursive: true })
const base = mkdtempSync(join(parent, 'live-'))
console.log('Evidence', base)
const desktop = process.argv.includes('--desktop')
const detach = process.argv.includes('--detach')
const service = await serve({ base })
const until = async (predicate, deadline = 240000) => {
  const end = Date.now() + deadline
  while (!predicate()) {
    assert(Date.now() < end, 'timeout')
    await wait(100)
  }
}
let browser, app, page, run
const errors = []
try {
  if (desktop) {
    process.env.EVERLIGHT_RL_PORT = new URL(service.origin).port
    app = await launch([
      process.env.EDITOR_ASAR || root,
      '--editor',
      '--user-data-dir=' + join(base, 'profile'),
    ])
    page = await app.firstWindow()
  } else {
    browser = await chromium.launch({ channel: 'chrome' })
    page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  }
  page.on('pageerror', (error) => {
    console.log('page error', error.message)
    errors.push(error.message)
  })
  page.on('console', (m) => {
    if (m.type() === 'error') console.log('console error', m.text().slice(0, 240))
  })
  page.setDefaultTimeout(60000)
  if (!desktop) {
    // Lose the first response after the manager has durably accepted the start.
    await page.route(
      '**/rl/v1/commands',
      async (route) => {
        const response = await route.fetch()
        assert.equal(response.status(), 202)
        await route.abort()
      },
      { times: 1 },
    )
    await page.goto(service.origin + '/')
  }
  await trainingLayout(page, true)
  const by = (id) => testId(page, id)
  await by('code').fill(service.code)
  await by('claim').click()
  await by('start').click()
  await by('open-started').click()
  await until(() => service.runs.runs.size, 15000)
  run = Array.from(service.runs.runs.values())[0]
  console.log('started', run.id)
  if (detach) {
    await by('pause').waitFor()
    await page.close()
  } else {
    await by('pause').click({ timeout: 120000 })
    await by('resume').waitFor()
    assert.equal(run.phase, 'paused')
    const count = run.buffered
    await wait(350)
    assert.equal(run.buffered, count)
    await by('resume').click()
    console.log('resumed', count)
    await page.locator('[data-rl-index="0"]').click()
    await painted(page, 0)
    await by('pin-0').click()
    const pinned = await by('panel-0').getAttribute('data-rl-key')
    await by('slot-B').click()
    await page.locator('[data-testid="rl-panel-1"][data-rl-slot="B"]').waitFor()
    assert.equal(await by('panel-0').getAttribute('data-rl-key'), pinned)
    console.log('pinned', pinned)
    await page.screenshot({ path: join(base, 'pinned.png') })
  }
  await until(() => !service.runs.busy)
  console.log('finished', run.phase, run.buffered, run.updates)
  assert.equal(run.phase, 'completed')
  assert.equal(run.buffered, 64)
  assert.equal(run.updates, 1)
  const input = JSON.parse(readFileSync(join(run.folder, 'inputs.json')))
  assert.equal(input.id, run.id)
  if (!detach) {
    await section(page, '수집과 갱신')
    await page
      .getByText(/갱신 후 정책 1/)
      .first()
      .waitFor()
    console.log((await by('metrics').innerText()).slice(0, 280))
    await section(page, '정책 비교')
    await page.locator('[data-probe="6"]').waitFor()
    assert.equal(run.reports.get(run.version).comparison.probes.length, 64)
    assert.equal(run.reports.get(run.version).issues.length, 0)
    await page.screenshot({ path: join(base, 'compare.png') })
    console.log('comparison', run.reports.get(run.version).comparison.changed)
    assert.equal(service.runs.runs.size, 1)
    if (desktop) {
      await app.evaluate(({ dialog }, dir) => {
        dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dir] })
      }, run.folder)
      await testId(tile(page, 'source'), 'open').click()
    } else await testId(tile(page, 'source'), 'files').setInputFiles(run.folder)
    await tile(page, 'source').getByText('저장된 기록', { exact: true }).waitFor()
    await page.locator('[data-testid="rl-pause"]').waitFor({ state: 'detached' })
    await page.waitForFunction((s) => {
      const key = document.querySelector('[data-testid="rl-panel-0"]')?.getAttribute('data-rl-key')
      return key && !key.includes(s)
    }, run.sourceRef)
    await page.locator('[data-rl-index="0"]').click()
    await section(page, '수집과 갱신')
    await page
      .getByText(/갱신 후 정책 1/)
      .first()
      .waitFor()
    await page.screenshot({ path: join(base, 'reopen.png') })
    console.log('reopened', (await by('metrics').innerText()).slice(0, 120))
    assert.deepEqual(errors, [])
  }
  console.log(service.stats)
} catch (e) {
  if (page && !page.isClosed()) {
    console.log((await page.locator('body').innerText()).slice(0, 1200))
    await page.screenshot({ path: join(base, 'failure.png') })
  }
  if (run)
    console.log(
      'last',
      run.phase,
      run.error,
      run.version,
      run.reports.get(run.version)?.issues?.slice(0, 4),
    )
  throw e
} finally {
  await closeTrainingWindow(app, page)
  await browser?.close()
  if (run?.phase === 'paused')
    service.runs.command({
      op: 'stop',
      commandId: 'cleanup',
      runId: run.id,
      attemptId: run.attemptId,
      expectedRevision: run.revision,
    })
  await until(() => !service.runs.busy)
  await service.close()
}
