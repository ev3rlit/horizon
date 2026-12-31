// Real controls, production bundle, no instrumentation of shaders, passes or workload.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { gzipSync } from 'node:zlib'
import { browserJob } from './device.mjs'
import { fixture, hash, policies } from '../03/collect.mjs'
import { validateVirtual } from '../../../../../../packages/rendering/src/lighting/metrics.ts'
import { dist } from './ledger.mjs'

const [
  label,
  views = 'tower-fhd,basin-fhd,tower,basin,detail',
  apis = 'webgpu,webgl2',
  hosts = 'standalone,editor',
  mode = 'edit',
  prefix = label,
] = process.argv.slice(2)
const out = join(import.meta.dirname, 'product', prefix)
const base = 'artifacts/virtualized-gi'
mkdirSync(out, { recursive: true })
for (const host of hosts.split(',')) {
  const root = resolve(base, label === 'V0' ? '03/20261231-v0' : '04/' + label, host)
  const digest = createHash('sha256')
  for (const file of readdirSync(root, { recursive: true })
    .filter((f) => /\.(html|js|css|wasm)$/.test(f))
    .sort())
    digest
      .update(file)
      .update('\0')
      .update(readFileSync(join(root, file)))
  const build = digest.digest('hex')
  if (label === 'V0')
    assert.equal(build, JSON.parse(readFileSync(new URL('../03/v0.json', import.meta.url))).builds[host])
  for (const id of views.split(','))
    for (const api of apis.split(',')) {
      const view = fixture.views.find((v) => v.id === id)
      assert(view)
      const { size, source, stillView } = view
      const stem = [host, api, id, mode].join('-')
      const file = join(out, stem + '.json.gz')
      if (existsSync(file)) continue
      const r = {
        host,
        api,
        id,
        build,
        mode,
        size,
        at: new Date().toISOString(),
        actualDisplay: null,
        steps: [],
        errors: [],
      }
      console.log('start', stem)
      const photo = host === 'standalone' && mode !== 'controls'
      try {
        await browserJob(root, file, r, async (page, url) => {
          await page.setViewportSize({ width: size[0] + 334, height: size[1] })
          const query = new URLSearchParams({
            sample: 'spatial-scan',
            quality: 'path',
            observation: id,
            renderer: 'virtual',
            api,
            view: String(view.shot + 1),
            detail: view.detail ? '1' : '0',
          })
          r.url = url + '?' + query
          await page.addInitScript(() => {
            const w = window
            const records = (w.controlLedger = [])
            let active, first, selected, started
            w.visual = []
            w.addEventListener(
              'click',
              (e) => {
                const key = e.target.closest('[data-action]')?.dataset.action
                if (!key || !e.isTrusted) return
                const c = document.querySelector('canvas[data-lighting]')
                active = {
                  action: key,
                  input: performance.now(),
                  before: c?.dataset.rendered,
                  submission: w.__lightingFrame?.submitted,
                }
                records.push(active)
              },
              true,
            )
            new MutationObserver(() => {
              const c = document.querySelector('canvas[data-lighting]')
              if (!c) return
              started ??= performance.now()
              const s = w.__lightingFrame
              if (!s || !c.dataset.rendered || s.submitted === w.visual.at(-1)?.[0]) return
              const now = performance.now()
              first ??= now
              if (s.policy === 'virtual' && s.virtual?.selection) selected ??= now
              w.startup = { started, first, selected }
              w.visual.push([
                s.submitted,
                now,
                s.policy,
                s.pendingSelection,
                s.admitted,
                s.published,
                s.support,
                s.budget?.reason,
                s.virtual?.selection,
                s.epoch,
              ])
              if (active && !active.complete && c.dataset.rendered !== active.before) {
                active.complete = now
                active.after = c.dataset.rendered
                active.receipt = s.submitted
                active.source = c.dataset.source
                active.policy = s.policy
              }
            }).observe(document, {
              attributes: true,
              subtree: true,
              childList: true,
              attributeFilter: ['data-rendered'],
            })
          })
          async function inspect(action, expected, index = 0) {
            if (action === 'open' || action === 'reopen') await page.goto(r.url)
            else if (action !== 'still')
              await page.locator('[data-action="' + action + '"]').click({ timeout: 5000 })
            const row = await (
              await page.waitForFunction(
                ({ expected, key, action }) => {
                  const c = document.querySelector('canvas[data-lighting]'),
                    s = window.__lightingFrame
                  const err = document.querySelector(
                    'output[data-status=error], output[data-status=unsupported]',
                  )
                  if (err) throw Error(err.innerText)
                  if (
                    !c ||
                    !s ||
                    c.dataset.rendered !== key ||
                    s.policy !== expected ||
                    c.dataset.policy !== expected
                  )
                    return
                  if (expected === 'virtual' && !s.virtual?.selection) return
                  if (action === 'still' && performance.now() - window.startup.selected < 2000) return
                  return {
                    time: performance.now(),
                    api: c.dataset.api,
                    source: c.dataset.source,
                    viewKey: c.dataset.rendered,
                    policy: c.dataset.policy,
                    first: c.dataset.firstPolicy,
                    firstKey: c.dataset.firstFrame,
                    size: [c.width, c.height],
                    css: [c.clientWidth, c.clientHeight],
                    stats: s,
                    startup: window.startup,
                  }
                },
                { expected, key: stillView[index], action },
                { timeout: 42000, polling: 50 },
              )
            ).jsonValue()
            assert.deepEqual(
              [row.css, row.size, row.source, row.api, row.first, row.firstKey, row.stats.pipeline],
              [size, size, source[index], api, 'direct', stillView[0], expected],
            )
            if (expected === 'virtual') validateVirtual(row.stats)
            r.steps.push({ action, ...row })
          }
          await inspect('open', 'virtual')
          await inspect('still', 'virtual')
          if (photo) {
            const png = await page.locator('canvas[data-lighting]').first().screenshot({ timeout: 7500 })
            assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], size)
            const name = stem + '.png'
            writeFileSync(join(out, name), png, { flag: 'wx' })
            r.photo = {
              name,
              sha256: hash(png),
              end: await page.evaluate(() => [performance.now(), window.__lightingFrame.submitted]),
            }
          }
          if (mode !== 'shot') {
            for (let i = 0; i < (mode === 'edit' ? 20 : 1); i++) {
              await inspect('edit', 'virtual', 1)
              await inspect('undo', 'virtual')
            }
            r.controls = await page.evaluate(() => window.controlLedger)
            assert.equal(r.controls.length, mode === 'edit' ? 40 : 2)
            for (const [n, event] of r.controls.entries()) {
              const j = 1 - (n % 2)
              assert.deepEqual(
                [event.action, event.after, event.before, event.source, event.policy],
                [j ? 'edit' : 'undo', stillView[j], stillView[1 - j], source[j], 'virtual'],
              )
              assert(event.receipt > event.submission && event.complete >= event.input)
            }
            for (const action of ['edit', 'undo']) {
              const xs = r.controls.filter((v) => v.action === action)
              r[action] = {
                ms: dist(xs.map((v) => v.complete - v.input)),
                submissions: dist(xs.map((v) => v.receipt - v.submission)),
              }
            }
            for (const policy of Object.values(policies)) await inspect(policy, policy)
          }
          r.visual = await page.evaluate(() => window.visual)
          if (mode !== 'shot') {
            await page.locator('[data-action="live"]').click({ timeout: 5000 })
            await page
              .locator('.spatial-scan:not(.print-view) canvas:not([data-lighting])')
              .first()
              .waitFor({ timeout: 9000 })
            r.closed = true
            await inspect('reopen', 'virtual')
          }
        })
      } catch (err) {
        r.errors.push(String(err).slice(0, 1000))
        process.exitCode = 1
      }
      r.end = new Date().toISOString()
      writeFileSync(file, gzipSync(JSON.stringify(r)), { flag: 'wx' })
      console.log(
        stem,
        r.steps.length,
        r.steps[1]?.stats.support,
        r.edit?.ms.p95,
        r.undo?.ms.p95,
        r.errors,
      )
    }
}
