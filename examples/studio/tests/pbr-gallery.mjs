import { build } from 'vite'
import { writeFile, mkdir } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { browserTest } from './browser.mjs'
const quick = process.argv.includes('--quick')
const plain = process.argv.includes('--plain')
const out = 'artifacts/pbr/' + (quick ? 'quick' : plain ? 'plain' : 'results')
await mkdir(out, { recursive: true })
await build({
  logLevel: 'error',
  build: {
    outDir: out + '/preview',
    rolldownOptions: {
      input: 'examples/studio/tests/pbr-gallery-entry.mjs',
      output: { entryFileNames: '[name].js' },
    },
  },
})
const runs = []
await browserTest(async (browser, url) => {
  for (const limit of quick ? [384, 0] : plain ? [0, 384, 384, 0] : [0, 384, 192, 192, 384, 0]) {
    const p = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 })
    const errors = []
    p.on('pageerror', (e) => {
      if (errors.length < 2) console.log(e.message)
      errors.push(e.message)
    })
    p.on('console', (m) => {
      if (m.type() === 'error' || /GPUValidationError|Invalid ShaderModule|TSL:/.test(m.text())) {
        if (errors.length < 2) console.log(m.text().slice(0, 800))
        errors.push(m.text().slice(0, 250))
      }
    })
    await p.goto(url + '/examples/studio/tests/bench.html')
    await p.addScriptTag({ url: url + '/' + out + '/preview/pbr-gallery-entry.js', type: 'module' })
    const setup = await p.evaluate(
      ([limit, n, plain]) => window.gallery(limit, n, plain),
      [limit, quick ? 36 : 216, plain],
    )
    console.log(limit, setup)
    assert.equal(setup.device.api, 'WebGPU')
    assert.equal(setup.device.software, false)
    if (limit) assert.equal(setup.stats.groups, setup.count)
    const shots = []
    for (const mark of ['all', 'close', 'middle', 'right', 'aisle', 'back']) {
      const { image, ...row } = await p.evaluate(
        ([m, save]) => window.settle(m, save),
        [mark, !runs.some((r) => r.limit === limit)],
      )
      shots.push(row)
      if (image) await writeFile(out + '/' + limit + '-' + mark + '.png', Buffer.from(image, 'base64'))
      console.log(mark, row.mem, row.high, row.delay, row.calls, row.faces)
      assert.deepEqual(errors.slice(0, 2), [])
    }
    const { rows, ...motion } = await p.evaluate((n) => window.motion(n), quick ? 60 : 360)
    console.log(motion, rows.at(-1).t - rows[0].t)
    assert.deepEqual(errors.slice(0, 2), [])
    await writeFile(out + '/trace-' + runs.length + '.json', JSON.stringify(rows))
    runs.push({ limit, setup, shots, motion })
    await writeFile(out + '/runs.json', JSON.stringify({ browser: browser.version(), runs }, null, 2))
    await p.close()
  }
})
