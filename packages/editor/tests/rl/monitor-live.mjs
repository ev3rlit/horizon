// Browser and packaged desktop acceptance. Drive the real manager from the six generic tools only.
import { launch } from '../../../../tests/launch.mjs'
import { closeTrainingWindow } from './desktop-close.mjs'
import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { join, resolve } from 'node:path'
import { mkdirSync, mkdtempSync } from 'node:fs'
import { setTimeout as wait } from 'node:timers/promises'
import { serve } from '../../scripts/rl/server.mjs'
import { button, fresh, search, tile, testId } from './canvas.mjs'

const root = resolve(import.meta.dirname, '../../../..')
const parent = join(root, 'artifacts/rl-editor-03')
mkdirSync(parent, { recursive: true })
const base = mkdtempSync(join(parent, 'monitor-'))
console.log('Evidence', base)
const service = await serve({
  base,
  attach: [join(root, 'docs/features/reinforcement-learning-editor/v3/record')],
})
const desktop = process.argv.includes('--desktop')
let browser, page, run, app
const errors = []
const by = (id) => testId(page, id)
const until = async (fn, timeout = 200000) => {
  const deadline = Date.now() + timeout
  while (!fn()) {
    assert(Date.now() < deadline, 'Training timed out')
    await wait(100)
  }
}
try {
  if (desktop) {
    process.env.EVERLIGHT_RL_PORT = new URL(service.origin).port
    app = await launch([
      process.env.EDITOR_ASAR || join(root, 'artifacts/everlight-engine-0.2.0.asar'),
      '--editor',
      '--user-data-dir=' + join(base, 'profile'),
    ])
    page = await app.firstWindow()
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1600, 1120))
  } else {
    browser = await chromium.launch({ channel: 'chrome' })
    page = await browser.newPage({ viewport: { width: 1600, height: 1120 } })
  }
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (msg) => {
    if (msg.type() === 'error') console.log('Chrome', msg.text().slice(0, 280))
  })
  const received = []
  page.on('response', async (response) => {
    if (response.status() >= 400) console.log('HTTP', response.status(), response.url())
    if (!response.url().includes('/frame?')) return
    try {
      const { frame } = await response.json()
      if (frame) received.push([frame.slot, frame.sequence, frame.scene.seed, frame.scene.frame])
    } catch {}
  })
  page.setDefaultTimeout(30000)
  if (!desktop) await page.goto(service.origin + '/')
  const board = await fresh(page)
  const input = await search(page, board, '강화학습 기본 배치', { x: 28, y: 26 })
  await input.press('Enter')
  await button(page, '여기에 삽입').click()
  await by('connect').click()
  const session = tile(page, 'session')
  const attached = [...service.runs.runs.values()][0]
  await session.getByLabel('등록된 실행').selectOption(attached.id)
  await page.locator('[data-testid="rl-returns"][data-count="6"]').waitFor()
  await by('observation-map').waitFor()
  assert.equal(await by('start').count(), 0)
  await by('code').fill(service.code)
  await by('claim').click()
  await by('start').click()
  await by('open-started').click()
  run = [...service.runs.runs.values()].find((r) => r.id !== attached.id)
  assert(run)
  await by('pause').click({ timeout: 120000 })
  await by('resume').waitFor()
  assert.equal(run.phase, 'paused')
  const world = by('world')
  const sample = (slot) =>
    page.locator(
      '[data-testid="rl-world"][data-source="worker"][data-mode="3d"][data-slot="' +
        slot +
        '"][data-sequence]',
    )
  await by('environments').locator('[data-slot="B"]').click({ timeout: 120000 })
  await page.locator('[data-testid="rl-world"][data-slot="B"][data-mode="3d"]').waitFor()
  await by('resume').click()
  await page.locator('[data-testid="rl-environment"][data-slot="B"]').waitFor()
  await sample('B').waitFor()
  const first = await world.evaluate((el) => [
    el.dataset.slot,
    Number(el.dataset.sequence),
    Number(el.dataset.seed),
    Number(el.dataset.frame),
  ])
  assert.equal((first[2] - 101000) % 4, 1)
  console.log('Live B', first)
  await page.waitForFunction((sequence) => {
    const game = document.querySelector('[data-testid="rl-world"][data-source="worker"][data-slot="B"]')
    return Number(game?.dataset.sequence) > sequence
  }, first[1])
  await page.screenshot({ path: join(base, 'live-b.png') })
  await by('environments').locator('[data-slot="C"]').click()
  await sample('C').waitFor()
  const next = await world.evaluate((el) => [
    el.dataset.slot,
    Number(el.dataset.sequence),
    Number(el.dataset.seed),
    Number(el.dataset.frame),
  ])
  console.log('Live C', next)
  assert.equal((next[2] - 101000) % 4, 2)
  await page.screenshot({ path: join(base, 'live-c.png') })
  await until(() => !service.runs.busy)
  if (!desktop) {
    assert(received.some((frame) => JSON.stringify(frame) === JSON.stringify(first)))
    assert(received.some((frame) => JSON.stringify(frame) === JSON.stringify(next)))
    console.log('Worker samples', received.length)
  }
  assert.equal(run.phase, 'completed')
  assert.equal(run.buffered, 64)
  assert.equal(run.updates, 1)
  await page.locator('[data-testid="rl-returns"][data-count="16"]').waitFor()
  await by('monitor-metrics').waitFor()
  await by('checkpoints').waitFor()
  assert.equal(await by('checkpoints').locator('summary').count(), 2)
  assert.equal(await by('environment').getAttribute('data-slot'), 'C')
  assert.equal(await tile(page, 'hand').count(), 0)
  await page
    .locator('[data-testid="rl-world"][data-source="record"][data-slot="C"][data-frame]')
    .waitFor()
  await page.screenshot({ path: join(base, 'monitor.png') })
  await button(page, '관측값').click()
  await by('observation-map').waitFor()
  await button(page, '게임 화면').click()
  await button(page, '이전 스텝').click()
  await button(page, '최신 따라가기').click()
  console.log('Completed', run.id, run.steps, run.buffered, run.updates)
  await session.getByLabel('등록된 실행').selectOption(attached.id)
  await page.locator('[data-testid="rl-returns"][data-count="6"]').waitFor()
  assert.equal(await by('environment').getAttribute('data-slot'), 'cart-1')
  assert.equal(await by('pause').count(), 0)
  assert.deepEqual(errors, [])
} catch (error) {
  if (page) {
    console.log(await page.locator('.rl-tool').allInnerTexts(), errors)
    await page.screenshot({ path: join(base, 'failure.png') })
  }
  throw error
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
