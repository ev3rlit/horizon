import { browserTest } from './browser.mjs'
import assert from 'node:assert/strict'
await browserTest(async (browser, url) => {
  const page = await browser.newPage({ viewport: { width: 480, height: 240 } })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text())
  })
  await page.goto(url + '/tests/bench.html')
  const report = await page.evaluate(async (gl) => {
    const { ThreeRenderer } = await import('/src/three/renderer.ts')
    const { Runtime, compile } = await import('/src/engine/index.ts')
    const { catalog } = await import('/src/studio/catalog.ts')
    const canvas = document.querySelector('canvas')
    const renderer = await ThreeRenderer.create(canvas, gl)
    renderer.resize(innerWidth, innerHeight)
    const runtime = new Runtime(renderer, async (world) => compile(world))
    const snapshots = []
    // Hash the actual output at a fixed playhead position on one machine.
    async function render(time) {
      runtime.clock.seek(time)
      runtime.draw()
      const b = await new Promise((resolve) => canvas.toBlob(resolve))
      const hash = await crypto.subtle.digest('SHA-256', await b.arrayBuffer())
      return [...new Uint8Array(hash)].map((n) => n.toString(16).padStart(2, '0')).join('')
    }
    for (let i = 0; i < 4; i++)
      for (const name of ['01-boreal.json', '02-solace.json']) {
        const world = JSON.parse(catalog[name])
        world.render.terrainCells = 128
        await runtime.load(JSON.stringify(world))
        const a = await render(3)
        const b = await render(8)
        const c = await render(3)
        const { textures, geometries } = renderer.stats
        snapshots.push({ name, textures, geometries, hash: a, changed: a !== b, repeat: a === c })
      }
    runtime.dispose()
    return snapshots
  }, process.env.GL === '1')
  console.table(report.map(({ hash, ...r }) => ({ ...r, hash: hash.slice(0, 12) })))
  assert.deepEqual(errors, [])
  for (const [i, row] of report.entries()) {
    assert.ok(row.changed && row.repeat, 'Time evaluation changed a previously rendered frame')
    if (i >= 2)
      assert.deepEqual(row, report[i % 2], 'Resource count or pixel hash drifted after a world swap')
  }
})
