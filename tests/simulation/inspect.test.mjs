import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Simulation } from '../../packages/engine/src/simulation/driver.ts'
import { inspect } from '../../examples/training/viewer.mjs'
import { openEditor } from '../../examples/training/inspect.mjs'

const cli = fileURLToPath(new URL('../../examples/training/inspect.mjs', import.meta.url))
const sim = new Simulation('arena')
const start = sim.reset({ seed: 71 })
const hit = sim.step(start.token, { blue: 1, red: 0 })
const next = sim.step(hit.token, { blue: 0, red: 0 })
sim.dispose()
const report = {
  matches: [{ id: 'trial', frames: [start, hit, next] }],
  pairs: [
    {
      candidate: 'trial',
      base: 'base',
      first: { decision: 1, field: 'state.red.hp', before: 100, after: 88 },
    },
  ],
  trace: [{ slot: 0, frame: hit }],
}
const rpc = { trace: [{ session: 'trial-1', slot: 'B', request: 42, frame: hit }] }

test('local tick intervals include only their end; bounded trace copies are not double counted', () => {
  const query = { match: 'trial', world: 'arena', episode: 1, generation: 1 }
  for (const [tick, decision] of [
    [0, 0],
    [1, 1],
    [12, 1],
    [13, 2],
    [24, 2],
  ]) {
    const result = inspect(report, { ...query, tick })
    assert.equal(result.total, 1)
    assert.equal(result.rows[0].frame.token.decision, decision)
  }
  assert.equal(inspect(report, { tick: 25 }).total, 0)
  assert.equal(inspect(report, { ...query, generation: 2 }).total, 0)
  const page = inspect(report, { offset: 1, limit: '1' })
  assert.deepEqual([page.total, page.clipped, page.rows.length], [3, true, 1])
  assert.equal(page.rows[0].difference.first.field, 'state.red.hp')
  assert.equal(page.rows[0].before.views.blue.mask[1], true)
  assert.equal(page.rows[0].frame.views.blue.mask[1], false)
  const mixed = { trace: [{ session: 'other', slot: 'B', request: 41, frame: start }, ...rpc.trace] }
  assert.equal(inspect(mixed, { request: 42 }).rows[0].before, undefined)
  assert.throws(() => inspect(report, { limit: 129 }))
  assert.throws(() => inspect(report, { tick: -1 }))
  assert.throws(() => inspect(report, { typo: 'x' }))
})

async function command(t, body, args) {
  const dir = await mkdtemp(join(tmpdir(), 'everlight-inspect-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const path = join(dir, 'report.json')
  await writeFile(path, JSON.stringify(body))
  return JSON.parse(execFileSync(process.execPath, [cli, path, ...args], { encoding: 'utf8' }))
}

test('saved CLI and editor queries recover the same joint action, event, observation and reward', async (t) => {
  const cliResult = await command(t, rpc, ['--session', 'trial-1', '--request', '42', '--slot', 'B'])
  assert.deepEqual(cliResult, inspect(rpc, { session: 'trial-1', request: 42, slot: 'B' }))
  assert.equal(inspect(rpc, { request: 41 }).total, 0)
  assert.equal(inspect(rpc, { slot: 'A' }).total, 0)
  const { frame } = cliResult.rows[0]
  assert.equal(frame.input.actions.blue.skill, 1)
  assert.equal(frame.events.find((e) => e.kind === 'hit').amount, 12)
  assert.equal(frame.views.red.observation[0], Math.fround(0.88))
  assert.equal(frame.rewards.blue, 0.119)
})

if (process.env.SIMULATION_BROWSER)
  test('offline editor selects first difference, reads another local file and matches CLI', async (t) => {
    const { chromium } = await import('playwright')
    const { server, url } = await openEditor(report, { tick: '24' })
    t.after(() => server.close())
    const browser = await chromium.launch({ channel: process.env.SIMULATION_BROWSER, headless: true })
    t.after(() => browser.close())
    const page = await browser.newPage()
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    await page.goto(url)
    await page.getByRole('heading', { name: '결정 2', exact: true }).waitFor({ timeout: 5000 })
    await page.selectOption('#pairs', 'trial')
    await page.locator('#diff').waitFor({ timeout: 5000 })
    const expected = await command(t, report, ['--match', 'trial', '--decision', '1'])
    assert.deepEqual(JSON.parse(await page.textContent('#raw')), expected.rows[0])
    await page.setInputFiles('#file', {
      name: 'trace.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(rpc)),
    })
    await page.waitForFunction(() => document.querySelector('#identity').textContent.includes('RPC 42'))
    assert.deepEqual(JSON.parse(await page.textContent('#raw')), rpc.trace[0])
    assert.equal((await fetch(new URL('/inspect.mjs', url))).status, 404)
    assert.deepEqual(errors, [])
  })

if (process.env.SIMULATION_BROWSER)
  test('the CLI and Chrome locate the same hit in a new worker study at physical tick 2', async (t) => {
    const { chromium } = await import('playwright')
    const { runStudy } = await import('../../examples/training/experiment.mjs')
    const { spec } = JSON.parse(
      await readFile(
        new URL('../../docs/measurements/simulation/03/study.json', import.meta.url),
        'utf8',
      ),
    )
    const study = await runStudy(spec, { workers: 2 })
    const query = { match: 'cooldownTicks_71_blue', tick: '2' }
    const result = await command(t, study, ['--match', query.match, '--tick', query.tick])
    assert.equal(result.total, 1)
    const [row] = result.rows
    assert.equal(row.difference.first.tick, 2)
    assert.ok(row.before.views.blue.mask[1])
    assert.ok(row.frame.events.some((e) => e.kind === 'hit' && e.tick === 2 && e.amount === 12))
    const { server, url } = await openEditor(study, query)
    t.after(() => server.close())
    const browser = await chromium.launch({ channel: process.env.SIMULATION_BROWSER, headless: true })
    t.after(() => browser.close())
    const page = await browser.newPage()
    await page.goto(url)
    await page.getByRole('heading', { name: '결정 1', exact: true }).waitFor({ timeout: 8000 })
    assert.deepEqual(JSON.parse(await page.textContent('#raw')), row)
  })
