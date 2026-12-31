// V0 collection. One complete product, browser, adapter, observation and trial per guarded run.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { cpus, release, totalmem } from 'node:os'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { gzipSync } from 'node:zlib'
import { browserJob } from '../../../../rendering/precomputed-lighting/evidence/04/browser.mjs'
import * as metrics from '../../../../../../packages/rendering/src/lighting/metrics.ts'
import * as observations from '../../../../../../examples/rendering/spatial-scan/hybrid-observations.ts'
import { collect, policies, fixture, hash } from './collect.mjs'
import { layers } from './layers.mjs'

const string = { type: 'string' }
const { values: o } = parseArgs({
  options: {
    root: string,
    host: string,
    api: string,
    observation: string,
    policy: string,
    out: string,
    run: { ...string, default: '1' },
    frames: { ...string, default: '720' },
    cycles: { ...string, default: '1' },
    ui: { type: 'boolean' },
    layers: { type: 'boolean' },
    pixel: { type: 'boolean' },
  },
})
const { host, api, observation, policy } = o
const requested = policies[policy]
const view = fixture.views.find((v) => v.id === observation)
const frames = Number(o.frames)
const trial = Number(o.run)
const cycles = Number(o.cycles)
assert(view && Object.hasOwn(policies, policy), 'Unknown observation or policy')
assert(['editor', 'standalone'].includes(host) && ['webgpu', 'webgl2'].includes(api))
assert(Number.isInteger(frames) && frames >= 1 && frames <= fixture.frames)
assert([1, 2, 3].includes(trial))
assert(!(o.ui && o.layers) && (!o.pixel || o.ui))
assert(cycles === 1 || (cycles === 20 && o.ui), 'Use --ui --cycles 20 for repeated controls')
const root = resolve(o.root)
assert(existsSync(join(root, 'index.html')), 'Build the product first')
const build = createHash('sha256')
for (const file of readdirSync(root, { recursive: true })
  .filter((s) => /\.(html|js|css|wasm)$/.test(s))
  .sort())
  build
    .update(file)
    .update('\0')
    .update(readFileSync(join(root, file)))
const mode = o.ui ? 'display' : o.layers ? 'layers' : 'timing'
const stem = [
  host,
  api,
  observation,
  policy,
  trial,
  mode,
  ...(mode === 'timing' ? [frames] : []),
  ...(cycles > 1 ? [cycles] : []),
].join('-')
const dir = resolve(o.out ?? 'artifacts/virtualized-gi')
mkdirSync(dir, { recursive: true })
const path = join(dir, stem + '.json.gz')
assert(!existsSync(path), 'Choose a fresh --out or trial')
const [width, height] = view.size
const params = new URLSearchParams({
  sample: 'spatial-scan',
  quality: 'path',
  renderer: requested,
  api,
  observation,
  view: String(1 + view.shot),
  detail: view.detail ? '1' : '0',
  ...(o.layers ? { layers: '1' } : !o.ui && { measure: '1', frames: String(frames) }),
})
const report = {
  schema: 1,
  run: stem + '-' + Date.now(),
  build: build.digest('hex'),
  host,
  api,
  trial,
  view: observation,
  requested: policy,
  mode,
  size: view.size,
  at: new Date().toISOString(),
  input: hash(JSON.stringify(view)),
  system: {
    os: release(),
    memory: totalmem(),
    cpu: cpus()[0]?.model,
    power: process.env.EVERLIGHT_POWER ?? null,
  },
  errors: [],
}

async function interact(page) {
  await page.addInitScript(() => {
    // Record the first changed completion notification after each trusted click.
    // A DOM notification is not a physical display timestamp.
    window.addEventListener(
      'click',
      (event) => {
        const action = event.target.closest('[data-action]')?.dataset.action
        if (!event.isTrusted || !['edit', 'undo'].includes(action)) return
        const canvas = document.querySelector('canvas[data-lighting]')
        const before = canvas.dataset.rendered
        const control = (window.__vgiControl = { action, inputMs: performance.now(), before })
        const changed = new MutationObserver(() => {
          if (canvas.dataset.rendered === before) return
          control.changedMs = performance.now()
          control.after = canvas.dataset.rendered
          control.submit = window.__lightingFrame?.submitted
          changed.disconnect()
        })
        changed.observe(canvas, { attributes: true, attributeFilter: ['data-rendered'] })
      },
      true,
    )
  })
  const play = observations.playback(observations.view(observation))
  const steps = (report.steps = [])
  const click = (name) => page.locator('[data-action="' + name + '"]').click({ timeout: 5000 })
  const inspect = async (step, expected, input, cycle) => {
    const start = performance.now()
    if (step === 'open' || step === 'reopen') await page.goto(report.url)
    else await click(step)
    const row = await (
      await page.waitForFunction(
        ({ expected, key, step }) => {
          const c = document.querySelector('canvas[data-lighting]')
          const status = document.querySelector('output[data-status]')
          if (['error', 'unsupported'].includes(status?.dataset.status)) throw Error(status.innerText)
          const stats = window.__lightingFrame
          if (
            !c ||
            c.dataset.rendered !== key ||
            c.dataset.policy !== expected ||
            stats?.policy !== expected
          )
            return
          if (expected === 'virtual' && !stats.virtual?.selection) return
          return {
            size: [c.width, c.height],
            css: [c.clientWidth, c.clientHeight],
            api: c.dataset.api,
            source: c.dataset.source,
            viewKey: c.dataset.rendered,
            first: c.dataset.firstPolicy,
            firstKey: c.dataset.firstFrame,
            control: ['edit', 'undo'].includes(step) ? window.__vgiControl : undefined,
            stats,
          }
        },
        { expected, key: input.viewKey, step },
        { timeout: step === 'open' ? 60000 : 15000 },
      )
    ).jsonValue()
    const elapsedMs = performance.now() - start
    assert.deepEqual(
      [row.size, row.css, row.api, row.source, row.first, row.firstKey],
      [view.size, view.size, api, input.sourceKey, 'direct', view.stillView[0]],
    )
    assert.equal(row.stats.pipeline, expected)
    if (expected === 'virtual') metrics.validateVirtual(row.stats)
    if (cycle) {
      assert.equal(row.control?.action, step)
      assert.equal(row.control?.after, input.viewKey)
      assert(row.control.changedMs >= row.control.inputMs && row.control.submit <= row.stats.submitted)
    }
    const png = await page.locator('canvas[data-lighting]').first().screenshot({ timeout: 5000 })
    assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], view.size)
    const name = stem + '-' + step + (cycle > 1 ? '-' + cycle : '') + '.png'
    writeFileSync(join(dir, name), png, { flag: 'wx' })
    steps.push({
      step,
      cycle,
      ...row,
      elapsedMs,
      actualDisplay: null,
      image: { name, sha256: hash(png) },
    })
  }
  const still = play('cold'),
    moved = play('cold', 120)
  await inspect('open', requested, still)
  await inspect('move', requested, moved)
  for (let cycle = 1; cycle <= cycles; cycle++) {
    await inspect('edit', requested, play('edit', 120), cycle)
    await inspect('undo', requested, moved, cycle)
  }
  for (const target of Object.values(policies)) await inspect(target, target, moved)
  if (o.pixel) {
    await page.locator('canvas[data-lighting]').first().click({ timeout: 5000 })
    const pixel = (report.pixel = await (
      await page.waitForFunction(
        () => {
          const value = document.querySelector('[data-pixel]')?.textContent
          if (value?.startsWith('{')) return JSON.parse(value)
          if (value && !value.includes('읽는 중')) throw Error(value)
        },
        undefined,
        { timeout: 12000 },
      )
    ).jsonValue())
    assert.equal(pixel.data.viewKey, moved.viewKey)
    assert.equal(pixel.data.policy, 'virtual')
    assert(
      pixel.data.roles.includes('lighting.layers') && pixel.data.roles.includes('lighting.receivers'),
    )
    assert(pixel.data.confidence >= 0 && pixel.data.confidence <= 1)
    for (const channel of ['emission', 'direct', 'indirect', 'total'])
      assert(
        pixel.data.linear[channel].length === 3 &&
          pixel.data.linear[channel].every((v) => Number.isFinite(v) && v >= 0),
      )
  }
  await click('close')
  await page.locator('.print-view:not([data-hybrid-view])').first().waitFor({ timeout: 8000 })
  steps.push({ step: 'close' })
  await inspect('reopen', requested, still)
  await click('live')
  await page
    .locator('.spatial-scan:not(.print-view) canvas:not([data-lighting])')
    .first()
    .waitFor({ timeout: 8000 })
  steps.push({ step: 'live' })
}

try {
  await browserJob(root, path, report, async (page, base) => {
    report.url = base + '?' + params
    await page.setViewportSize({ width: width + 334, height })
    report.system.scale = await page.evaluate(() => devicePixelRatio)
    assert.equal(report.system.scale, 1)
    try {
      if (o.ui) return await interact(page)
      await page.goto(report.url)
      if (o.layers) return await layers(page, report, view, dir, stem)
      report.raw = await (
        await page.waitForFunction(
          () => {
            const raw = window.__lightingRun
            if (raw && raw.status !== 'running') return raw
            const err = document.querySelector('output[data-status=error],.spatial-scan [role=alert]')
            if (err) throw Error(err.innerText)
          },
          undefined,
          { timeout: 79000 },
        )
      ).jsonValue()
      assert.equal(report.raw.frames, frames)
      assert.equal(report.raw.status, 'done', report.raw.error)
    } catch (error) {
      // Preserve the point of failure even if the browser never reached a finished run.
      report.partial = await page
        .evaluate(() => {
          const canvas = document.querySelector('canvas[data-lighting]')
          const rows = window.__lightingRun?.rows
          return {
            canvas: canvas?.dataset && { ...canvas.dataset },
            message: document.querySelector('output[data-status]')?.innerText,
            elapsedMs: performance.now(),
            count: rows?.length,
            tail: rows?.slice(-2),
            last: window.__lightingFrame,
          }
        })
        .catch(() => null)
      throw error
    }
  })
  if (mode === 'timing') report.timing = collect(report)
} catch (error) {
  report.errors.push(String(error).slice(0, 2000))
  throw error
} finally {
  writeFileSync(path, gzipSync(JSON.stringify(report)), { flag: 'wx' })
  console.log(
    path,
    report.adapter,
    report.errors,
    report.steps?.map((s) => s.step) ?? report.capture?.coverage ?? report.timing?.events,
  )
}
