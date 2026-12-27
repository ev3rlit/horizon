// Default: 03 instrumentation smoke. --persistent runs the 04 protocol once.
import { withGpuPage } from '../packages/rendering/tools/gpu-page.ts'
import { within } from '../packages/rendering/tools/gpu-guard.ts'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { existsSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'

const cases = JSON.parse(
  readFileSync('docs/features/semantic-spatial-interface/v3/contract-cases.json', 'utf8'),
)
const font = readFileSync('node_modules/@fontsource/ibm-plex-mono/files/' + cases.display.font)
assert.equal(createHash('sha256').update(font).digest('hex'), cases.display.fontSha256)
const fixture = cases.measurement
const persistent = process.argv.includes('--persistent')
const out = join(
  'artifacts/semantic-spatial-interface/v3',
  new Date().toISOString().replaceAll(':', '-'),
  'surface-measure',
)
mkdirSync(out, { recursive: true })
const mode = persistent ? 'persistent' : 'instrumentation'
const evidence = {
  mode,
  head: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
  fixture,
  font: cases.display.fontSha256,
  rows: [],
  state: 'pending',
}
function save() {
  writeFileSync(join(out, 'report.json'), JSON.stringify(evidence))
}
console.log(out)
save()
try {
  for (const backend of ['webgpu', 'webgl2'])
    for (let run = 1; run <= (persistent ? fixture.runs : 1); run++) {
      // Before reserving a device only. Never retry partial or failed measurements.
      const until = Date.now() + Math.min(600000, Number(process.env.EVERLIGHT_SURFACE_WAIT_MS ?? 0))
      while (existsSync(join(tmpdir(), 'everlight-execution-gpu.lock')) && Date.now() < until)
        await delay(500)
      await withGpuPage(
        'scripts/v3-surface-measure.ts',
        async (page, { browser }) => {
          for (const path of ['values', 'widths', 'cameraX']) {
            await page.reload()
            const adapter = await within('prepare', 20000, () =>
              page.evaluate(
                (args) => globalThis.prepare(...args),
                [backend, path, font.toString('base64')],
              ),
            )
            const row = {
              backend,
              run,
              path,
              browser: browser.version(),
              adapter,
              warmup: [],
              records: [],
            }
            evidence.rows.push(row)
            const one = () =>
              within('sample', 16000, () => page.evaluate(() => globalThis.sampleEight()))
            try {
              for (let index = 0; index < (persistent ? fixture.warmup : 0); index++)
                row.warmup.push(await one())
              for (let index = 0; index < (persistent ? fixture.samples : 1); index++) {
                const sample = await one()
                row.records.push(sample)
                assert.deepEqual(
                  sample.rows.map((item) => item.input),
                  fixture[path],
                )
                if ((index + 1) % 10 === 0) save()
              }
              row.K = row.records.reduce((s, r) => s + r.K, 0)
              if (persistent)
                row.p95 = Object.fromEntries(
                  ['cpuMs', 'deviceMs', 'elapsedMs'].map((key) => [
                    key,
                    row.records.map((r) => r[key]).sort((a, b) => a - b)[fixture.rank - 1],
                  ]),
                )
              console.log(
                backend,
                path,
                run,
                row.records.length,
                'samples; K',
                row.K,
                'p95',
                row.p95 ?? 'not measured',
              )
            } finally {
              save()
              await page.evaluate(() => globalThis.disposeSample())
            }
          }
        },
        { gpu: 'profile', viewport: { width: 1920, height: 1080 } },
      )
    }
  evidence.state = 'complete'
} catch (error) {
  evidence.state = 'stopped'
  evidence.error = String(error.stack)
  throw error
} finally {
  save()
}
