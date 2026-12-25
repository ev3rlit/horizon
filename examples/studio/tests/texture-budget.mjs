import { build } from 'vite'
import { mkdir, writeFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { browserTest } from './browser.mjs'
const out = 'artifacts/coast/budget/measured'
await mkdir(out, { recursive: true })
await build({
  logLevel: 'error',
  build: {
    outDir: out + '/preview',
    rolldownOptions: {
      input: 'examples/studio/tests/texture-budget-entry.mjs',
      output: { entryFileNames: '[name].js' },
    },
  },
})
const quick = process.argv.includes('--quick')
const runs = []
const marks = ['strand', 'gate', 'grains', 'pool', 'flight', 'return']
await browserTest(async (browser, url) => {
  for (const limit of quick ? [0, 136, 6] : [6, 0, 192, 136, 136, 192, 0]) {
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 })
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('console', (m) => {
      if (m.type() === 'error' || /GPUValidationError|Invalid ShaderModule|TSL:/.test(m.text())) {
        if (!errors.length) console.error(m.text().slice(0, 600))
        errors.push(m.text().slice(0, 200))
      }
    })
    await page.goto(url + '/examples/studio/tests/bench.html')
    await page.addScriptTag({
      type: 'module',
      url: url + '/' + out + '/preview/texture-budget-entry.js',
    })
    const { device, loaded, first } = await page.evaluate((limit) => window.openCoast(limit), limit)
    assert.equal(device.api, 'WebGPU')
    assert.equal(device.software, false)
    const run = { limit, loaded, first, shots: [] }
    console.log('start', limit, first.instances, first.mib, first.reserved)
    const capture = !runs.some((r) => r.limit === limit)
    for (const mark of marks) {
      const { image, ...row } = await page.evaluate(
        async ({ mark, capture }) => {
          const { engine, settle, canvas, gpu } = window.bench
          const row = await settle(mark)
          engine.draw()
          const image = capture ? canvas.toDataURL().split(',')[1] : null
          await gpu.submitted()
          return { ...row, image }
        },
        { mark, capture },
      )
      if (image) await writeFile(out + '/' + limit + '-' + mark + '.png', Buffer.from(image, 'base64'))
      console.log(
        limit,
        mark,
        row.visible,
        row.mib.toFixed(2),
        row.reserved.toFixed(2),
        row.stable.toFixed(1),
        row.layers.map((s) => s.weight).join(''),
      )
      run.shots.push(row)
    }
    if (limit !== 6) {
      const rows = await page.evaluate((count) => window.measure(count), quick ? 180 : 720)
      await writeFile(out + '/trace-' + runs.length + '.json', JSON.stringify(rows))
      const duration = rows.at(-1).t - rows[0].t + rows.at(-1).ms
      console.log(
        'motion',
        limit,
        (rows.length * 1000) / duration,
        Math.max(...rows.map((r) => r.peak)),
        Math.max(...rows.map((r) => r.mib)),
        rows.filter((r) => r.waiting).length,
      )
      run.trace = runs.length
    }
    await page.evaluate(() => window.bench.engine.dispose())
    await page.close()
    assert.deepEqual(errors.slice(0, 3), [])
    runs.push(run)
    await writeFile(out + '/runs.json', JSON.stringify({ browser: browser.version(), runs }, null, 2))
  }
})
