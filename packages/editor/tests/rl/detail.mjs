import { trainingLayout, painted, selectRun } from './canvas.mjs'
// Run --check for a four-selection correctness probe. Reserve --measure for stage 04.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { cpus, platform, release } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { chromium } from 'playwright'
import { serve } from '../../scripts/rl/server.mjs'

const [mode, dir, file] = process.argv.slice(2)
const measure = mode === '--measure'
assert(
  dir && (measure ? file && !existsSync(file) : mode === '--check' && !file),
  'detail.mjs --check RUN_DIRECTORY | --measure RUN_DIRECTORY NEW_OUTPUT_JSON',
)
const root = resolve(import.meta.dirname, '../../../..')
const planText = readFileSync(
  join(root, 'docs/features/reinforcement-learning-editor/contract.ko.md'),
  'utf8',
)
const plan = JSON.parse([...planText.matchAll(/^```json\n([\s\S]*?)^```/gm)][1][1])
const parent = join(root, 'artifacts/rl-editor-03')
mkdirSync(parent, { recursive: true })
const base = mkdtempSync(join(parent, 'detail-'))
const folder = measure ? resolve(dir) : join(base, 'sample')
if (!measure) cpSync(resolve(dir), folder, { recursive: true })
const hash = (path) => createHash('sha256').update(readFileSync(path)).digest('hex')
const inputs = JSON.parse(readFileSync(join(folder, 'inputs.json')))
const service = await serve({ base, attach: [folder] })
const run = service.runs.runs.get(inputs.id)
const samples = []
let browser
try {
  const start = Date.now()
  while (
    !run.reports
      .get(run.version)
      ?.checks.some((c) => c.label === '게임 재생' && c.status.endsWith('행 일치'))
  ) {
    assert(Date.now() - start < 90000, 'replay did not complete')
    await wait(100)
  }
  const version = run.version
  const report = run.reports.get(version)
  assert.deepEqual(report.issues, [])
  const rows = report.rows
    .filter((r) => r.decision > 0)
    .sort(
      (a, b) =>
        a.generation - b.generation ||
        a.decision - b.decision ||
        plan.slots.indexOf(a.slot) - plan.slots.indexOf(b.slot),
    )
  assert.equal(rows.length, 64)
  assert.deepEqual(
    rows.map((r) => r.event.seed).filter((_, i) => i % 16 < 4),
    Array.from({ length: plan.journeys }, (_, i) => plan.firstSeed + i),
  )
  browser = await chromium.launch({ channel: 'chrome' })
  const [width, height] = plan.viewport
  const page = await browser.newPage({
    viewport: { width, height },
    deviceScaleFactor: plan.deviceScaleFactor,
  })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Network.enable')
  await cdp.send('Network.setCacheDisabled', { cacheDisabled: true })
  // Ignore only automatic following while loading the list. No detail can populate the cache.
  const pattern = '**/detail?*'
  let automatic = 0
  await page.route(pattern, (route) => {
    automatic++
    return route.abort()
  })
  await page.goto(service.origin)
  await trainingLayout(page, true)
  await selectRun(page, inputs.id)
  await page.locator('[data-rl-index="63"]').waitFor({ state: 'attached' })
  await page.waitForFunction(() => document.querySelectorAll('[data-rl-index]').length === 64)
  await wait(150)
  await page.unroute(pattern, undefined, { behavior: 'wait' })
  assert(automatic > 0)
  assert.equal(await page.locator('[data-rl-painted]').count(), 0)
  if (!measure) {
    // Complete an older request after choosing a different key.
    let release, ready
    const delayed = new Promise((done) => (release = done))
    const intercepted = new Promise((done) => (ready = done))
    await page.route(
      pattern,
      async (route) => {
        const response = await route.fetch()
        ready()
        await delayed
        await route.fulfill({ response }).catch(() => {})
      },
      { times: 1 },
    )
    await page.locator('[data-rl-index="1"]').click()
    await intercepted
    await page.locator('[data-rl-index="2"]').click()
    await painted(page, 2)
    release()
    await wait(200)
    assert.equal(await page.getByTestId('rl-panel-0').getAttribute('data-rl-key'), rows[2].key)
    assert.equal(await page.getByTestId('rl-panel-1').getAttribute('data-rl-key'), rows[2].key)
  }
  await page.evaluate(() => performance.setResourceTimingBufferSize(2048))
  for (let i = 0; i < (measure ? plan.selections : 4); i++) {
    const index = (i * plan.stride) % rows.length
    const row = rows[index]
    const sample = {
      i,
      index,
      key: row.key,
      action: row.event.action,
      ticks: row.event.point.ticks,
      allowed: row.before.point.mask.filter(Boolean).length,
      timeout: plan.timeoutMs,
    }
    try {
      const button = page.locator('[data-rl-index="' + index + '"]')
      await button.evaluate((el) => {
        performance.clearResourceTimings()
        el.addEventListener(
          'click',
          (event) => {
            window.rlClicked = event.timeStamp
          },
          { once: true },
        )
      })
      await button.click({ timeout: plan.timeoutMs })
      const timing = await page.evaluate(async ({ key, index, ticks, action, allowed, timeout }) => {
        const clicked = window.rlClicked
        const frame = () => new Promise((done) => requestAnimationFrame(done))
        const matches = () => {
          const left = document.querySelector('[data-testid="rl-panel-0"]')
          const right = document.querySelector('[data-testid="rl-panel-1"]')
          return (
            left?.dataset.rlPainted === String(index) &&
            right?.dataset.rlPainted === String(index) &&
            left?.dataset.rlKey === key &&
            right?.dataset.rlKey === key &&
            left.querySelector('.rl-caption').innerText.includes('손패') &&
            left.querySelector('.rl-caption').innerText.includes('허용 ' + allowed + '/') &&
            left.querySelectorAll('.rl-grid button[data-allowed="true"]').length === allowed &&
            right.querySelector('.rl-caption strong').innerText.startsWith(action + ' ·') &&
            right.querySelector('footer span').innerText === ticks + '틱' &&
            !!right.querySelector('canvas[data-rl-frame]')
          )
        }
        while (!matches() && performance.now() - clicked < timeout) await frame()
        await frame()
        const elapsedMs = (await frame()) - clicked
        const resources = performance
          .getEntriesByType('resource')
          .filter((r) => r.name.includes('/detail?') && new URL(r.name).searchParams.get('key') === key)
        const responseMs = resources[0]?.responseStart - clicked
        return {
          elapsedMs,
          responseMs: resources.length ? responseMs : null,
          requests: resources.length,
          ok: !!matches() && elapsedMs > 0 && elapsedMs <= timeout,
        }
      }, sample)
      samples.push({ ...sample, ...timing })
    } catch (err) {
      samples.push({ ...sample, ok: false, error: err.message })
    }
  }
  const valid = samples.every((s) => s.ok) && !errors.length && version === run.version
  if (measure) {
    const p95Ms = valid ? samples.map((s) => s.elapsedMs).sort((a, b) => a - b)[plan.rank - 1] : null
    const evidence = {
      plan,
      inputs: {
        id: inputs.id,
        task: inputs.task,
        spec: inputs.spec_sha256,
        space: inputs.space_sha256,
        python: inputs.python,
        dependencies: inputs.dependencies,
      },
      source: hash(join(folder, 'run/records.ndjson')),
      lock: hash(join(root, 'package-lock.json')),
      git: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim(),
      browser: browser.version(),
      cpu: cpus()[0].model,
      platform: platform(),
      os: release(),
      node: process.version,
      errors,
      samples,
      valid,
      p95Ms,
      pass: valid && p95Ms <= plan.maxP95Ms,
    }
    writeFileSync(file, JSON.stringify(evidence, null, 2) + '\n', { flag: 'wx' })
    console.log({ p95Ms, pass: evidence.pass })
  }
  assert(valid, JSON.stringify({ errors, failed: samples.filter((s) => !s.ok).slice(0, 2) }))
  if (!measure) {
    const meta = join(folder, 'inputs.json')
    await page.getByTestId('rl-pin-0').click()
    writeFileSync(meta, '{')
    await page.getByTestId('rl-panel-0').waitFor({ state: 'detached' })
    await page.getByTestId('rl-panel-1').waitFor({ state: 'detached' })
    writeFileSync(meta, readFileSync(join(resolve(dir), 'inputs.json')))
    await page.locator('[data-rl-index="63"]').waitFor({ state: 'attached' })
    await page.locator('[data-rl-index="0"]').click()
    await painted(page, 0)
    assert.notEqual(await page.getByTestId('rl-panel-0').getAttribute('data-rl-key'), rows[0].key)
    assert.deepEqual(errors, [])
    console.log('Pinned views invalidated after malformed metadata, restored under new keys')
  }
  console.log(
    mode,
    inputs.id,
    samples.length,
    'frames verified',
    samples.slice(0, 4).map((s) => s.index),
  )
} finally {
  await browser?.close()
  await service.close()
}
