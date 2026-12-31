import assert from 'node:assert/strict'
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { gzipSync } from 'node:zlib'
import { setTimeout as releaseDevice } from 'node:timers/promises'
import { build } from 'vite'
import { resolveSources, fingerprint } from './build.mjs'
import { browserJob } from './device.mjs'
import { fixture, hash } from '../03/collect.mjs'
import { measure } from '../../../../../../packages/rendering/src/lighting/metrics.ts'
const [label, ids = 'tower-fhd,basin-fhd,tower,basin,detail', apis = 'webgpu,webgl2', trials = '1,2,3'] =
  process.argv.slice(2)
const root = resolve('artifacts/virtualized-gi/04', label, 'original')
const dest = join(import.meta.dirname, 'raw', label + '-A01')
mkdirSync(dest, { recursive: true })
if (!existsSync(join(root, 'index.html'))) {
  await build({
    configFile: resolve('examples/rendering/spatial-scan/vite.config.ts'),
    resolve: resolveSources,
    logLevel: 'error',
    build: {
      emptyOutDir: false,
      outDir: root,
      rollupOptions: {
        input: join(import.meta.dirname, 'original-browser.mjs'),
        output: { entryFileNames: 'a01.js' },
      },
    },
  })
  writeFileSync(
    join(root, 'index.html'),
    '<html><head><link rel="icon" href="data:,"></head><body style="margin:0;overflow:hidden"><script type="module" src="./a01.js"></script></body></html>',
    { flag: 'wx' },
  )
}
const bundle = fingerprint(root)
if (ids === 'build') console.log(bundle)
else
  for (const trial of trials.split(','))
    for (const id of ids.split(','))
      for (const api of apis.split(',')) {
        const v = fixture.views.find((v) => v.id === id)
        const report = {
          api,
          trial,
          id,
          size: v.size,
          bundle,
          at: new Date().toISOString(),
          errors: [],
          purpose: 'A01 regression',
          actualDisplay: null,
        }
        const file = join(dest, [api, id, trial].join('-') + '.json.gz')
        if (existsSync(file)) continue
        try {
          await browserJob(root, file, report, async (page, url) => {
            await page.goto(url)
            await page.evaluate(
              ([id, api]) => {
                window.original(id, api).catch((e) => (window.failed = e.message))
              },
              [id, api],
            )
            await page
              .waitForFunction(() => window.failed || window.recording?.status === 'done', undefined, {
                timeout: Math.max(1, 83600 - (Date.now() - Date.parse(report.admittedAt))),
                polling: 100,
              })
              .catch((err) => {
                if (err.name !== 'TimeoutError') throw err
              })
            const raw = JSON.parse(
              await page.evaluate(() => JSON.stringify(window.recording ?? { error: window.failed })),
            )
            report.raw = raw
            assert.equal(raw.status, 'done', raw.error ?? 'deadline')
            const summary = measure(raw, fixture.segments)
            for (const [i, r] of raw.rows.entries()) {
              assert.deepEqual(r.completion, { submission: r.stats.submitted, epoch: r.stats.epoch })
              assert(i === 0 || r.stats.submitted > raw.rows[i - 1].stats.submitted)
            }
            for (const phase of fixture.segments) {
              const path = raw.rows
                .filter((r) => r.segment === phase)
                .map((r) => JSON.stringify([r.id, r.time, r.sourceKey, r.viewKey]) + '\n')
                .join('')
              assert.equal(hash(path), v.motion[Number(phase === 'edit')])
            }
            report.summary = summary
          })
        } catch (e) {
          report.errors.push(String(e).slice(0, 830))
          process.exitCode = 1
        }
        report.end = new Date().toISOString()
        writeFileSync(file, gzipSync(JSON.stringify(report)), { flag: 'wx' })
        console.log(id, api, trial, report.raw?.rows?.length, report.errors)
        // Leave a complete 450 ms admission turn for an already queued diagnostic.
        await releaseDevice(500)
      }
