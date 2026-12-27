// An unmodified CLI process owns the schedule. The browser holds no trainer credentials.
import { painted, section, selectRun, tile, trainingLayout } from './canvas.mjs'
import { chromium } from 'playwright'
import { mkdtempSync, mkdirSync, existsSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { join, resolve } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { WebSocket } from 'ws'
import { serve } from '../../scripts/rl/server.mjs'
import { compareRuns } from './records-equivalence.mjs'
const root = resolve(import.meta.dirname, '../../../..')
const dir = join(root, 'artifacts/rl-editor-03')
mkdirSync(dir, { recursive: true })
const base = mkdtempSync(join(dir, 'attach-'))
console.log('Evidence', base)
const folder = join(base, 'cli')
const child = spawn(
  process.execPath,
  ['--import', 'tsx', 'examples/spellimals/learning/run.mjs', 'learn', folder],
  { cwd: root, stdio: 'inherit' },
)
const done = once(child, 'exit')
let server, browser, ws
try {
  while (!existsSync(join(folder, 'inputs.json'))) {
    assert.equal(child.exitCode, null)
    await wait(100)
  }
  server = await serve({ base, attach: [folder] })
  const run = Array.from(server.runs.runs.values())[0]
  const { origin } = server
  const session = await fetch(origin + '/rl/v1/session')
  ws = new WebSocket(origin.replace('http:', 'ws:') + '/rl/v1/summary', {
    origin,
    headers: { cookie: session.headers.get('set-cookie').split(';')[0] },
  })
  const skipped = []
  ws.on('message', (data) => {
    const { epoch, seq, skipped: gap } = JSON.parse(data)
    if (gap) skipped.push(gap)
    setTimeout(() => {
      if (ws.readyState === 1) ws.send(JSON.stringify({ type: 'ack', epoch, seq }))
    }, 1000).unref()
  })
  await once(ws, 'open')
  ws.send(
    JSON.stringify({ type: 'subscribe', major: 1, minMinor: 0, maxMinor: 0, required: ['liveSummary'] }),
  )
  browser = await chromium.launch({ channel: 'chrome' })
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  page.setDefaultTimeout(160000)
  await page.goto(origin + '/')
  await trainingLayout(page, true)
  await selectRun(page, run.id)
  await tile(page, 'source').getByText('읽기 전용', { exact: true }).waitFor()
  assert.equal(child.exitCode, null)
  await page.locator('[data-rl-index="0"]').click()
  await painted(page, 0)
  await page.getByTestId('rl-pin-0').click()
  const key = await page.getByTestId('rl-panel-0').getAttribute('data-rl-key')
  await page.getByTestId('rl-slot-B').click()
  assert.equal(await page.getByTestId('rl-pause').count(), 0)
  await page.context().setOffline(true)
  await wait(1250)
  await page.context().setOffline(false)
  await page.locator('[data-rl-index="63"]').waitFor()
  assert.equal(await page.getByTestId('rl-panel-0').getAttribute('data-rl-key'), key)
  await page.getByTestId('rl-latest-1').click()
  assert.equal((await done)[0], 0)
  await section(page, '정책 비교')
  await page.locator('[data-probe="6"]').waitFor()
  await page.screenshot({ path: join(base, 'cli.png') })
  assert.equal(run.phase, 'attached')
  assert(skipped.length > 0)
  assert.equal(server.stats.peakPending, 1)
  console.log('read-only', run.steps, skipped, server.stats)
  if (process.argv[2]) console.log(compareRuns(resolve(process.argv[2]), folder))
} finally {
  ws?.terminate()
  await browser?.close()
  await server?.close()
  await done
}
