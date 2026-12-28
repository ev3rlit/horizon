import { trainingLayout, painted, section, selectRun } from './canvas.mjs'
// P4-D. Explicitly provide a trusted local smoke run. Never load a model from a browser upload.
// node --import tsx packages/editor/tests/rl/advice.mjs artifacts/spellimals-learning/03
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { chromium } from 'playwright'
import { serve } from '../../scripts/rl/server.mjs'

assert.equal(process.argv.length, 3, 'Expected one trusted RUN_DIRECTORY')
const root = resolve(import.meta.dirname, '../../../..')
const folder = resolve(process.argv[2])
const spec = join(folder, 'spec')
const bundle = join(folder, 'run/after')
const python = join(root, 'examples/spellimals/learning/python')
const parent = join(root, 'artifacts/rl-editor-03')
mkdirSync(parent, { recursive: true })
const base = mkdtempSync(join(parent, 'advice-'))
console.log('Evidence', base)
const read = (name) => readFileSync(join(folder, name), 'utf8')
const { id } = JSON.parse(read('inputs.json'))
const records = read('run/records.ndjson').trim().split('\n').map(JSON.parse)
const decisions = records.filter((r) => r.event.action !== undefined)
function fingerprints() {
  return readdirSync(folder, { recursive: true })
    .sort()
    .map((name) => {
      const path = join(folder, name)
      return [
        name,
        lstatSync(path).isFile() ? createHash('sha256').update(readFileSync(path)).digest('hex') : null,
      ]
    })
}
const original = fingerprints()
const child = spawn(
  process.env.PYTHON ||
    join(python, '.venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python'),
  ['-B', join(python, 'policy.py'), '--spec', spec, '--bundle', bundle, '--port', '0'],
  { stdio: ['ignore', 'pipe', 'inherit'] },
)
const closed = once(child, 'close')
let server, browser, page
try {
  const lines = createInterface({ input: child.stdout })
  const [line] = await Promise.race([
    once(lines, 'line', { signal: AbortSignal.timeout(60000) }),
    closed.then(() => {
      throw Error('Frozen policy did not start')
    }),
  ])
  const { endpoint, ...policy } = JSON.parse(line)
  assert.match(endpoint, /^127\.0\.0\.1:\d+$/)
  assert.equal(policy.bundleId, read('run/after/bundle.id').trim())
  server = await serve({ base, attach: [folder], policy: { policy: endpoint, spec, bundle } })
  const run = server.runs.runs.get(id)
  assert.equal(run.phase, 'attached')
  browser = await chromium.launch({
    channel: process.env.CHROMIUM_PATH ? undefined : 'chrome',
    executablePath: process.env.CHROMIUM_PATH,
    chromiumSandbox: true,
  })
  page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  page.setDefaultTimeout(20000)
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  const by = (key) => page.getByTestId('rl-' + key)
  const alternative = by('alternative')
  const accept = by('accept-advice')
  const path = '/rl/v1/advice'
  const calls = []
  page.on('request', (req) => {
    if (req.method() === 'POST') calls.push(new URL(req.url()).pathname)
  })
  await page.goto(server.origin)
  await trainingLayout(page, true)
  const report = page.waitForResponse(
    (r) => new URL(r.url()).pathname === '/rl/v1/runs/' + id + '/report' && r.ok(),
  )
  await selectRun(page, id)
  const header = await (await report).json()
  assert.deepEqual(header.policy, policy)
  const session = await page.request.get(server.origin + '/rl/v1/session')
  assert.equal((await session.json()).owner, false)
  async function select(i) {
    await page.locator('[data-rl-index="' + i + '"]').click()
    await painted(page, i)
    await section(page, '한 선택 분기')
    await by('ask').waitFor()
    return by('panel-0').getAttribute('data-rl-key')
  }
  const seen = new Set()
  // Fetch the actual policy reply each time, controlling only the browser's delivery of it.
  async function hold(index) {
    const key = await by('panel-0').getAttribute('data-rl-key')
    const held = Promise.withResolvers()
    await page.route('**' + path, (route) => held.resolve(route), { times: 1 })
    const request = page.waitForRequest('**' + path)
    await by('ask').click()
    const input = (await request).postDataJSON()
    const route = await held.promise
    assert(input.requestId && !seen.has(input.requestId))
    seen.add(input.requestId)
    const { requestId } = input
    assert.deepEqual(input, {
      requestId,
      runId: id,
      attemptId: run.attemptId,
      version: header.version,
      key,
      bundleId: policy.bundleId,
    })
    const response = await route.fetch({ timeout: 10000 })
    assert.equal(response.status(), 200)
    const answer = await response.json()
    const { action } = answer
    assert.deepEqual(answer, { ...policy, requestId, key, version: header.version, action })
    const recorded = decisions[index]
    const previous = records.find(
      ({ token }) =>
        token.slot === recorded.token.slot &&
        token.generation === recorded.token.generation &&
        token.episode === recorded.token.episode &&
        token.decision + 1 === recorded.token.decision,
    )
    const mask = previous.event.point.mask
    assert.equal(mask[action], true)
    return {
      action,
      recorded: recorded.event.action,
      mask,
      answer,
      send: (json = answer) => route.fulfill({ status: 200, json }),
    }
  }
  const first = await select(0)
  const delayed = await hold(0)
  assert.notEqual(await select(1), first)
  const before = await alternative.inputValue()
  await delayed.send()
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
  )
  assert.equal(await by('advice').count(), 0)
  assert.equal(await accept.count(), 0)
  assert.equal(await alternative.inputValue(), before)
  assert.equal(await select(0), first)
  const edited = await hold(0)
  await alternative.selectOption({ index: 1 })
  const originalChoice = await alternative.inputValue()
  await edited.send()
  assert.equal(await accept.count(), 0)
  const timeout = await hold(0)
  await by('advice-error').waitFor({ timeout: 5000 })
  await timeout.send()
  assert.equal(await accept.count(), 0)
  assert.equal(await alternative.inputValue(), originalChoice)
  for (const patch of [
    { requestId: 'stale' },
    { key: 'stale' },
    { version: -1 },
    { bundleId: '0'.repeat(64) },
    { specSha256: '0'.repeat(64) },
    { task: 'wrong-task' },
    { action: undefined },
    { action: delayed.mask.indexOf(false) },
  ]) {
    const pending = await hold(0)
    await pending.send({ ...pending.answer, ...patch })
    await by('advice-error').waitFor()
    assert.equal(await accept.count(), 0)
    assert.equal(await alternative.inputValue(), originalChoice)
    assert.equal(await by('branches').count(), 0)
  }
  // Verify that a recommendation requires an explicit choice and then a separate simulation.
  let confirmed = false
  for (let i = 0; i < decisions.length; i++) {
    const key = await select(i)
    let pending = await hold(i)
    if (pending.recorded === pending.action) {
      await pending.send()
      await by('advice').filter({ hasText: '기록과 같은 행동' }).waitFor()
      assert.equal(await accept.count(), 0)
      continue
    }
    if (String(pending.action) === (await alternative.inputValue())) {
      // Change the preview while a response is in flight, then request it explicitly.
      const other = pending.mask.findIndex((v, n) => v && n !== pending.action && n !== pending.recorded)
      assert(other >= 0)
      await alternative.selectOption(String(other))
      await pending.send()
      await by('ask').waitFor()
      assert.equal(await accept.count(), 0)
      pending = await hold(i)
    }
    const prior = await alternative.inputValue()
    await pending.send()
    await accept.waitFor()
    assert.notEqual(prior, String(pending.action))
    await by('advice-error').filter({ hasText: '추천이 만료' }).waitFor({ timeout: 6000 })
    assert.equal(await accept.count(), 0)
    assert.equal(await alternative.inputValue(), prior)
    pending = await hold(i)
    await pending.send()
    await accept.waitFor()
    assert.equal(await alternative.inputValue(), prior)
    await accept.click()
    await page
      .getByRole('status')
      .filter({ hasText: policy.bundleId.slice(0, 8) })
      .filter({ hasText: '사본에 적용' })
      .waitFor()
    assert.equal(await alternative.inputValue(), String(pending.action))
    assert.equal(await by('branches').count(), 0)
    await by('fork').click()
    await by('branches').waitFor()
    const actions = await by('branches').locator('code').allTextContents()
    assert.deepEqual(
      actions.map((line) => Number(line.split(' → ')[0])),
      [pending.recorded, pending.action],
    )
    assert.equal(await by('panel-0').getAttribute('data-rl-key'), key)
    await page.screenshot({ path: join(base, 'manual.png') })
    console.log('P4-D manual branch', {
      index: i,
      recorded: pending.recorded,
      recommendation: pending.action,
      requests: seen.size,
    })
    confirmed = true
    break
  }
  assert(confirmed)
  assert(calls.every((p) => p === path) && calls.length === seen.size)
  assert.equal(server.runs.busy, false)
  assert.deepEqual(errors, [])
} catch (error) {
  if (page && !page.isClosed())
    await page.screenshot({ path: join(base, 'failure.png') }).catch(() => {})
  throw error
} finally {
  await browser?.close()
  await server?.close()
  if (child.exitCode === null) child.kill()
  await closed
  assert.deepEqual(fingerprints(), original)
}
