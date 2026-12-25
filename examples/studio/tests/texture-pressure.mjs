// A separate hardware residency test. Use 512 distinct colour tiles so the
// budget can't pass solely by coalescing the five instanced Brimvik sets.
import assert from 'node:assert/strict'
import { writeFile, mkdir } from 'node:fs/promises'
import { browserTest } from './browser.mjs'
await browserTest(async (browser, url) => {
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text().slice(0, 200))
  })
  await page.goto(url + '/examples/studio/tests/bench.html')
  const result = await page.evaluate(async () => {
    const { TextureBudget, mipBytes } = await import('/packages/engine/src/texture-budget.ts')
    const T = await import('/node_modules/three/build/three.webgpu.js')
    const gpu = new T.WebGPURenderer({ canvas: document.querySelector('canvas') })
    await gpu.init()
    if (!gpu.backend.isWebGPUBackend) throw Error('Native WebGPU required')
    const images = await Promise.all(
      ['coast_land_rocks_02', 'coastal_cliff_04'].map(async (id) => {
        const response = await fetch('/examples/studio/assets/virtual/' + id + '-color.jpg')
        return createImageBitmap(await response.blob())
      }),
    )
    const bytes = mipBytes(256)
    const pool = new TextureBudget(32 * 2 ** 20)
    const initial = gpu.info.memory.texturesSize
    const live = new Map(),
      seen = new Set()
    let peak = 0,
      uploads = 0
    function dispose(key) {
      const map = live.get(key)
      map.dispose()
      map.image.close()
      live.delete(key)
      pool.release(key)
    }
    for (let i = 0; i <= 32; i++) {
      const start = (16 - Math.abs(i - 16)) * 32
      const demand = Array.from({ length: 512 }, (_, n) => ({
        key: String(n),
        bytes,
        visible: 512 - ((n + 512 - start) % 512),
      }))
      const first = pool.plan(demand)
      for (const key of first.retire) dispose(key)
      const { admitted } = pool.plan(demand)
      for (const key of admitted) {
        if (live.has(key)) continue
        const n = Number(key)
        const image = await createImageBitmap(
          images[n >> 8],
          (n % 16) * 256,
          ((n >> 4) % 16) * 256,
          256,
          256,
        )
        const map = new T.Texture(image)
        map.colorSpace = T.SRGBColorSpace
        map.needsUpdate = true
        gpu.initTexture(map)
        live.set(key, map)
        seen.add(key)
        uploads++
      }
      await gpu.backend.device.queue.onSubmittedWorkDone()
      peak = Math.max(peak, gpu.info.memory.texturesSize - initial)
      if (peak > pool.limit || live.size !== admitted.size) throw Error('GPU pressure exceeded budget')
    }
    for (const key of live.keys()) dispose(key)
    images.forEach((image) => image.close())
    const after = gpu.info.memory.texturesSize - initial
    gpu.dispose()
    return {
      distinct: seen.size,
      uploads,
      allBytes: bytes * 512,
      trackedPeak: peak,
      after,
      ...pool.stats,
    }
  })
  assert.equal(result.distinct, 512)
  assert.equal(result.after, 0)
  assert.equal(result.reserved, 0)
  assert.ok(result.peak > 31 * 2 ** 20)
  assert.deepEqual(errors, [])
  console.log(result)
  await mkdir('artifacts/coast/budget', { recursive: true })
  await writeFile('artifacts/coast/budget/pressure.json', JSON.stringify(result, null, 2) + '\n')
  await page.close()
})
