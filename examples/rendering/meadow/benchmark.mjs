// npm run build:graphics && node examples/rendering/meadow/benchmark.mjs
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { gzipSync } from 'node:zlib'
import { join } from 'node:path'
import { startBrowser, renderPage, output } from './test-browser.mjs'
import { trail } from './trail.mjs'

export function describe(rows) {
  const pick = (list, p) => list.sort((a, b) => a - b)[Math.ceil(p * list.length) - 1] ?? null
  const round = (n) => (n === null ? null : +n.toFixed(3))
  const values = (k) => rows.flatMap((r) => (r[k] === null ? [] : [r[k]]))
  const avg = (list) => (list.length ? list.reduce((a, b) => a + b, 0) / list.length : null)
  const cadence = values('ms'),
    gpu = values('gpu')
  const passes = {}
  for (const r of rows)
    for (const [id, value] of Object.entries(r.passes)) {
      passes[id] = (passes[id] ?? 0) + value
    }
  const largest = Object.entries(passes)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4)
    .map(([name, v]) => [name, round(v / gpu.length)])
  return {
    frames: rows.length,
    fps: round(1000 / avg(cadence)),
    p50: round(pick(cadence, 0.5)),
    p95: round(pick(cadence, 0.95)),
    p99: round(pick(cadence, 0.99)),
    over25: cadence.filter((n) => n > 25).length,
    cpuP95: round(pick(values('cpu'), 0.95)),
    gpuSamples: gpu.length,
    gpuP50: round(pick(gpu, 0.5)),
    gpuP95: round(pick(gpu, 0.95)),
    largest,
    candidates: [Math.min(...values('candidates')), Math.max(...values('candidates'))],
  }
}
const [mode = 'full', singleApi, singleHeight, reachArg] = process.argv.slice(2)
const canopy = mode === 'canopy'
const forest = mode === 'forest'
const soak = mode === 'soak' || mode === 'soak-repeat'
if (reachArg) assert.ok(['1', '2', '4', '8'].includes(reachArg) && mode !== 'stress')
const quick = mode === 'probe'
const stress = mode === 'stress'
assert.ok(
  ['probe', 'stress', 'full', 'repeat', 'soak', 'soak-repeat', 'forest', 'canopy'].includes(mode),
)
if (singleApi) assert.ok(['webgpu', 'webgl2'].includes(singleApi))
if (singleHeight) assert.ok(['1080', '2160'].includes(singleHeight))
const browser = await startBrowser()
const summary = []
try {
  for (const api of singleApi ? [singleApi] : ['webgpu', 'webgl2']) {
    for (const height of singleHeight ? [Number(singleHeight)] : [1080, 2160]) {
      for (const reach of stress ? [1, 2, 4, 8] : [Number(reachArg ?? 2)]) {
        const { page, hardware, startup, check, advance } = await renderPage(
          browser,
          api,
          height,
          '&reach=' + reach,
        )
        assert.equal(hardware.reach, reach)
        const facts = { ...hardware, chrome: browser.version(), startup, run: new Date().toISOString() }
        console.log(JSON.stringify(facts))
        await advance(quick ? 24 : 90)
        const runs = []
        if (soak) page.setDefaultTimeout(130000)
        for (const id of canopy || forest
          ? [3]
          : soak
            ? [6]
            : stress
              ? [1]
              : quick
                ? [1, 3, 6]
                : [1, 2, 3, 4, 5, 7, 8, 6]) {
          const warmup = quick ? 16 : 48
          if (forest) await page.evaluate(trail, warmup)
          const duration = canopy
            ? 8000
            : forest
              ? 12000
              : soak
                ? 75000
                : quick
                  ? 1100
                  : id === 6
                    ? 15000
                    : 3200
          await page.evaluate((view) => {
            window.framesForTest.length = 0
            window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Digit' + view }))
            window.dispatchEvent(new KeyboardEvent('keyup', { code: 'Digit' + view }))
          }, id)
          await page.waitForFunction(
            ({ id, duration, warmup }) => {
              const a = window.framesForTest
              return a[warmup]?.view === id && a.at(-1).now - a[warmup].now >= duration
            },
            { id, duration, warmup },
          )
          // Wait for the asynchronous GPU receipts past the measurement end.
          await advance(16)
          const rows = await page.evaluate(
            ({ warmup, duration }) => {
              const frames = window.framesForTest.slice(warmup)
              const end = frames.findIndex((r) => r.now - frames[0].now >= duration)
              return frames.slice(0, end).map((r, i) => {
                const { cost, ...row } = r
                return {
                  ...row,
                  ms: +(frames[i + 1].now - r.now).toFixed(4),
                  gpu: cost?.gpu ?? null,
                  missing: cost?.missing ?? null,
                  passes: cost?.passes ?? {},
                }
              })
            },
            { warmup, duration },
          )
          assert.ok(rows.length > 12)
          const ids = new Set()
          for (const row of rows) {
            assert.equal(row.view, id)
            assert.deepEqual(row.renderSize, hardware.size)
            assert.ok(row.ms > 0 && row.cpu >= 0 && Number.isSafeInteger(row.submission))
            assert.ok(!ids.has(row.submission))
            ids.add(row.submission)
          }
          if (forest) {
            const a = rows[0].pose,
              b = rows.at(-1).pose
            assert.ok(Math.hypot(a.x - b.x, a.z - b.z) > 25)
          }
          const totals = describe(rows)
          console.log(JSON.stringify({ view: id, ...totals }))
          runs.push({ view: id, warmup, duration, totals, rows })
          await check()
        }
        const aggregate = describe(runs.flatMap((s) => s.rows))
        const stem = mode + '-' + api + '-' + height + (stress || reachArg ? '-' + reach : '')
        writeFileSync(
          join(output, stem + '.json.gz'),
          gzipSync(JSON.stringify({ facts, runs, aggregate }), { level: 9 }),
        )
        summary.push({ facts, aggregate, views: runs.map(({ view, totals }) => ({ view, ...totals })) })
        await page.close()
      }
    }
  }
  writeFileSync(
    join(
      output,
      [mode, singleApi, singleHeight, reachArg, 'summary'].filter(Boolean).join('-') + '.json',
    ),
    JSON.stringify(summary, null, 2) + '\n',
  )
} finally {
  await browser.close()
}
