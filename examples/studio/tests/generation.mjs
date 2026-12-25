import { browserTest } from './browser.mjs'
import { mkdir, writeFile } from 'node:fs/promises'
import assert from 'node:assert/strict'

// Isolate generator time and structured cloning from all graphics work.
await browserTest(async (browser, url) => {
  const page = await browser.newPage()
  await page.goto(url + '/examples/studio/tests/bench.html')
  const measurements = await page.evaluate(async () => {
    const { parseWorld, generateParts } = await import('/packages/engine/src/index.ts')
    const { catalog } = await import('/examples/studio/host/catalog.ts')
    const spawn = () => new Worker('/src/host/generator.worker.ts', { type: 'module' })
    const shared = spawn()
    const samples = []
    const process = (worker, message) =>
      new Promise((resolve, reject) => {
        worker.onmessage = (e) => resolve(e.data)
        worker.onerror = (e) => reject(new Error(e.message))
        worker.postMessage(message)
      })
    try {
      for (const count of [1, 8]) {
        const source = parseWorld(catalog['01-boreal.json'])
        const base = source.architecture.features
        source.architecture.features = Array.from({ length: count }, (_, i) =>
          base.map((f) => ({ ...f, id: f.id + '-' + i })),
        ).flat()
        const job = {
          world: source,
          changes: { terrain: false, noise: false, sections: true, rocks: false },
        }
        for (let i = -2; i < 20; i++) {
          source.architecture.features[0].pylon += 2
          const start = performance.now()
          const direct = generateParts(job)
          const sync = performance.now()
          const warm = await process(shared, job)
          const clone = performance.now()
          const worker = spawn()
          const cold = await process(worker, job)
          const end = performance.now()
          worker.terminate()
          if (i >= 0)
            samples.push({
              n: direct.sections.length,
              ok:
                direct.sections.length === warm.sections.length &&
                warm.sections.length === cold.sections.length,
              direct: sync - start,
              warmWorker: clone - sync,
              coldWorker: end - clone,
            })
        }
      }
    } finally {
      shared.terminate()
    }
    return samples
  })
  assert.ok(measurements.every((s) => s.ok))
  for (const n of new Set(measurements.map((s) => s.n))) {
    const group = measurements.filter((s) => s.n === n)
    for (const key of ['direct', 'warmWorker', 'coldWorker']) {
      const a = group.map((x) => x[key]).sort((a, b) => a - b)
      console.log(n, key, 'p50', a[9].toFixed(2), 'p95', a[18].toFixed(2), 'max', a[19].toFixed(2))
    }
  }
  await mkdir('artifacts/generation', { recursive: true })
  await writeFile(
    'artifacts/generation/results.json',
    JSON.stringify({ version: browser.version(), measurements }, null, 2) + '\n',
  )
})
