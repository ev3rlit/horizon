// Each (API, observation, policy, trial) is one fresh guarded browser.
// No timing splices. Save even an unfinished product ledger when the deadline permits.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { readdirSync, readFileSync, writeFileSync, mkdirSync, existsSync, statfsSync } from 'node:fs'
import { cpus, release, totalmem } from 'node:os'
import { join, resolve } from 'node:path'
import { gzipSync } from 'node:zlib'
import { browserJob } from './device.mjs'
import { instrumentFences } from './fences.mjs'
import { fixture, hash, policies } from '../03/collect.mjs'
import { layers } from '../03/layers.mjs'

const [
  label,
  mode,
  policyList = 'V,A,B',
  views = 'tower-fhd,basin-fhd,tower,basin,detail',
  apis = 'webgpu,webgl2',
  trials = mode === 'timing' ? '1,2,3' : '1',
  host = 'standalone',
  prefix = label,
] = process.argv.slice(2)
const base = 'artifacts/virtualized-gi'
assert(/^[a-zA-Z0-9-]+$/.test(label) && /^[a-zA-Z0-9-]+$/.test(prefix))
assert(['timing', 'layers'].includes(mode) && ['editor', 'standalone'].includes(host))
const root = resolve(base, label === 'V0' ? '03/20261231-v0' : '04/' + label, host)
const dir = mode === 'timing' ? join(import.meta.dirname, 'raw', prefix) : join(base, '04', prefix, mode)
mkdirSync(dir, { recursive: true })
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
function power() {
  try {
    return execFileSync('pmset', ['-g', 'batt'], { encoding: 'utf8' }).split('\n')[0]
  } catch {
    return null
  }
}
let failed = 0
for (const attempt of trials.split(',')) {
  const trial = Number(attempt)
  assert([1, 2, 3].includes(trial))
  for (const id of views.split(','))
    for (const api of apis.split(',')) {
      const view = fixture.views.find((v) => v.id === id)
      assert(view && ['webgpu', 'webgl2'].includes(api))
      const order = policyList.split(',')
      for (let i = 0; i < order.length; i++) {
        const requested = order[(i + trial - 1) % order.length]
        assert(Object.hasOwn(policies, requested))
        const stem = [host, api, id, requested, trial, mode, ...(mode === 'timing' ? [720] : [])].join(
          '-',
        )
        const file = join(dir, stem + '.json.gz')
        if (existsSync(file)) continue
        if (existsSync(join(base, '04', 'pause-' + prefix))) process.exit(2)
        const disk = statfsSync(dir)
        assert(disk.bavail * disk.bsize > 5 * 2 ** 30, 'Keep free space for the host')
        const [width, height] = view.size
        const params = new URLSearchParams({
          sample: 'spatial-scan',
          quality: 'path',
          renderer: policies[requested],
          api,
          observation: id,
          view: String(view.shot + 1),
          detail: view.detail ? '1' : '0',
          ...(mode === 'layers' ? { layers: '1' } : { measure: '1', frames: '720' }),
        })
        const report = {
          schema: 1,
          run: prefix + '-' + stem + '-' + Date.now(),
          build,
          host,
          api,
          trial,
          view: id,
          requested,
          mode,
          size: view.size,
          at: new Date().toISOString(),
          input: hash(JSON.stringify(view)),
          system: { os: release(), cpu: cpus()[0]?.model, memory: totalmem(), power: power() },
          errors: [],
        }
        console.log(report.at, stem, 'start')
        try {
          await browserJob(root, file, report, async (page, url) => {
            report.url = url + '?' + params
            await page.setViewportSize({ width: width + 334, height })
            report.system.scale = await page.evaluate(() => devicePixelRatio)
            assert.equal(report.system.scale, 1)
            if (prefix.endsWith('fences')) {
              assert(api === 'webgl2' && mode === 'timing')
              await instrumentFences(page)
            }
            await page.goto(report.url)
            if (mode === 'layers') return layers(page, report, view, dir, stem)
            const left = Math.max(1, 84000 - (Date.now() - Date.parse(report.admittedAt)))
            let timedOut = false
            try {
              await page.waitForFunction(
                () =>
                  (window.__lightingRun && window.__lightingRun.status !== 'running') ||
                  !!document.querySelector('output[data-status=error],.spatial-scan [role=alert]'),
                undefined,
                { timeout: left, polling: 150 },
              )
            } catch (err) {
              if (err.name !== 'TimeoutError') throw err
              timedOut = true
            }
            const raw = await page.evaluate(() =>
              JSON.stringify(
                window.__lightingRun ?? {
                  status: 'missing',
                  error: document.querySelector('output[data-status=error],.spatial-scan [role=alert]')
                    ?.innerText,
                },
              ),
            )
            report.raw = JSON.parse(raw)
            if (prefix.endsWith('fences')) {
              report.fences = JSON.parse(
                await page.evaluate(() => JSON.stringify(window.__diagnosticFences)),
              )
              assert(report.fences.trace.length)
            }
            assert(!timedOut, 'observation exceeded capture window')
            assert.equal(report.raw.status, 'done', report.raw.error ?? 'unfinished')
            assert.equal(report.raw.frames, 720)
            assert.equal(report.raw.rows.length, 2880)
          })
        } catch (err) {
          report.errors.push(String(err).slice(0, 1000))
          failed++
        }
        report.end = new Date().toISOString()
        writeFileSync(file, gzipSync(JSON.stringify(report), { level: 5 }), { flag: 'wx' })
        console.log(
          report.end,
          stem,
          report.adapter,
          report.raw?.rows?.length ?? report.capture?.coverage,
          report.errors,
        )
      }
    }
}
if (failed) process.exitCode = 1
