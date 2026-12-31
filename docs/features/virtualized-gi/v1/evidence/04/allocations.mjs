// Diagnostic only. Pair a heap reading bracketed by the same live GPU inventory.
// Do not promote a sample, reservations or retained CPU storage to a physical peak.
import { mkdirSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { gzipSync } from 'node:zlib'
import assert from 'node:assert/strict'
import { browserJob } from './device.mjs'
import { fingerprint } from './build.mjs'
import { fixture, hash } from '../03/collect.mjs'
import { allocationProbe } from './allocation-probe.mjs'
import { glFormats } from '../../../../../../packages/rendering/src/device/webgl2/formats.ts'
import { formatInfo } from '../../../../../../packages/rendering/src/device/shared/formats.ts'

const [label, ids = 'tower-fhd,basin-fhd,tower,basin,detail', apis = 'webgpu,webgl2', prefix = label] =
  process.argv.slice(2)
const root = resolve(
  'artifacts/virtualized-gi',
  label === 'V0' ? '03/20261231-v0' : '04/' + label,
  'standalone',
)
const build = fingerprint(root)
if (label === 'V0')
  assert.equal(
    build,
    JSON.parse(readFileSync(new URL('../03/v0.json', import.meta.url))).builds.standalone,
  )
const out = join(import.meta.dirname, 'storage', prefix)
mkdirSync(out, { recursive: true })
const formats = Object.fromEntries(Object.entries(formatInfo).map(([key, v]) => [key, v.bytes]))
const gl = Object.fromEntries(Object.entries(glFormats).map(([key, v]) => [key, v[0]]))
for (const id of ids.split(','))
  for (const api of apis.split(',')) {
    const name = join(out, api + '-' + id + '.json.gz')
    if (existsSync(name)) continue
    const v = fixture.views.find((row) => row.id === id),
      size = v.size
    const r = {
      id,
      api,
      build,
      size,
      at: new Date().toISOString(),
      instrument: hash(allocationProbe.toString()),
      samples: [],
      errors: [],
    }
    console.log(label, id, api, 'allocations')
    try {
      await browserJob(root, name, r, async (page, url) => {
        await page.setViewportSize({ width: size[0] + 334, height: size[1] })
        const cdp = await page.context().newCDPSession(page)
        await page.addInitScript(allocationProbe, { api, formats, gl })
        r.url =
          url +
          '?' +
          new URLSearchParams({
            sample: 'spatial-scan',
            quality: 'path',
            observation: id,
            renderer: 'direct',
            api,
            view: String(v.shot + 1),
            detail: v.detail ? '1' : '0',
          })
        const sample = async (action, policy, edited = false, n = 3) => {
          const key = v.stillView[edited ? 1 : 0]
          const source = v.source[edited ? 1 : 0]
          await page.waitForFunction(
            ({ key, policy }) => {
              const s = window.giAllocation?.snapshot()
              const error = document.querySelector(
                'output[data-status=error],output[data-status=unsupported]',
              )
              if (error) throw Error(error.innerText)
              if (s?.errors?.length) throw Error(JSON.stringify(s.errors))
              return s?.frame === key && s.pipeline === policy && (policy !== 'virtual' || s.selection)
            },
            { key, policy },
            { timeout: 40000 },
          )
          for (let k = 0; k < n; k++) {
            // Issue the three probes on one ordered session. The driver may
            // still submit in between, in which case the sample is rejected.
            const snapshot = () =>
              cdp
                .send('Runtime.evaluate', {
                  expression: 'window.giAllocation.snapshot()',
                  returnByValue: true,
                })
                .then((r) => r.result.value)
            const [before, heap, after] = await Promise.all([
              snapshot(),
              cdp.send('Runtime.getHeapUsage'),
              snapshot(),
            ])
            const agreed =
              before.revision === after.revision &&
              before.frame === after.frame &&
              before.policy === after.policy &&
              before.epoch === after.epoch
            r.samples.push({ action, policy, k, before, heap, after, agreed })
            for (const row of [before, after]) {
              assert.deepEqual(
                [row.frame, row.source, row.native, row.api, row.policy, row.errors],
                [key, source, size, api, policy, []],
              )
              assert(row.count.texture > 0 && row.count.buffer > 0)
              assert.equal(row.count.texture + row.count.buffer, row.created - row.returned)
              assert(row.bytes.texture + row.bytes.buffer >= row.resources)
            }
            if (k < n - 1)
              await page.waitForFunction((s) => window.__lightingFrame?.submitted > s, after.submitted, {
                timeout: 3000,
              })
          }
        }
        await page.goto(r.url)
        await sample('open', 'direct', false, 6)
        for (const [action, control, policy] of [
          ['first', 'virtual', 'virtual'],
          ['edit', 'edit', 'virtual'],
          ['undo', 'undo', 'virtual'],
          ['return', 'direct', 'direct'],
          ['second', 'virtual', 'virtual'],
        ]) {
          await page.evaluate((a) => window.giAllocation.mark(a), action)
          await page.locator('[data-action="' + control + '"]').click({ timeout: 5000 })
          await sample(action, policy, control === 'edit')
          if (action === 'first' || action === 'second') {
            await page.waitForTimeout(2000)
            await sample(action + '+2s', policy, false, 6)
          }
        }
        r.peaks = await page.evaluate(() => window.giAllocation.peaks)
      })
    } catch (e) {
      r.errors.push(String(e).slice(-900))
      process.exitCode = 1
    }
    r.end = new Date().toISOString()
    writeFileSync(name, gzipSync(JSON.stringify(r)), { flag: 'wx' })
    console.log(id, api, r.samples.length, r.samples.filter((s) => s.agreed).length, r.errors)
  }
