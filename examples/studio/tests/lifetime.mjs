import { browserTest } from './browser.mjs'
import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { measureRGB } from '../../../tests/pixels.mjs'
const output = process.env.OUT ?? 'artifacts/lifetime'
const cycles = Number(process.env.CYCLES ?? 4)
assert.ok(Number.isInteger(cycles) && cycles >= 3 && cycles <= 100)
await mkdir(output, { recursive: true })
await browserTest(async (browser, url) => {
  const page = await browser.newPage({ viewport: { width: 720, height: 300 } })
  const errors = []
  const liveWorkers = new Set()
  page.on('worker', (worker) => {
    liveWorkers.add(worker)
    worker.on('close', () => liveWorkers.delete(worker))
  })
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error' || /GPUValidationError|GL_INVALID|shader error/i.test(m.text()))
      errors.push(m.text().slice(0, 300))
  })
  // No default load. The initial Studio load below uses the reduced test raster.
  await page.goto(url + '/examples/studio/tests/bench.html?world=empty')
  const report = await page.evaluate(
    async ({ gl, cycles }) => {
      const { ThreeRenderer } = await import('/src/three/renderer.ts')
      const { Studio } = await import('/examples/studio/app/controller.ts')
      const { catalog } = await import('/examples/studio/host/catalog.ts')
      const canvas = document.querySelector('canvas')
      canvas.style.cssText = 'width:100vw;height:100vh'
      // Track outstanding callbacks, not the cumulative number of RAF calls.
      const raf = new Map(),
        workers = new Set(),
        observers = new Set(),
        listeners = new Set()
      let launched = 0,
        peak = 0
      const request = window.requestAnimationFrame.bind(window)
      const cancel = window.cancelAnimationFrame.bind(window)
      window.requestAnimationFrame = (callback) => {
        const id = request((t) => {
          raf.delete(id)
          callback(t)
        })
        raf.set(id, callback)
        return id
      }
      window.cancelAnimationFrame = (id) => {
        raf.delete(id)
        cancel(id)
      }
      window.Worker = class extends Worker {
        constructor(...args) {
          super(...args)
          workers.add(this)
          launched++
          peak = Math.max(peak, workers.size)
        }
        terminate() {
          workers.delete(this)
          super.terminate()
        }
      }
      window.ResizeObserver = class extends ResizeObserver {
        observe(...args) {
          observers.add(this)
          return super.observe(...args)
        }
        disconnect() {
          observers.delete(this)
          super.disconnect()
        }
      }
      const renderer = await ThreeRenderer.create(canvas, gl)
      const add = EventTarget.prototype.addEventListener
      const remove = EventTarget.prototype.removeEventListener
      // Account for listeners installed by the Studio and shared viewport,
      // including the private HMR event targets using the same abort signal.
      EventTarget.prototype.addEventListener = function (type, fn, options) {
        if (
          this === window ||
          this === document ||
          this === canvas ||
          (options?.signal && this instanceof EventTarget)
        ) {
          const row = { target: this, type, fn }
          listeners.add(row)
          if (options?.signal)
            add.call(options.signal, 'abort', () => listeners.delete(row), { once: true })
        }
        return add.call(this, type, fn, options)
      }
      EventTarget.prototype.removeEventListener = function (type, fn, options) {
        for (const row of listeners)
          if (row.target === this && row.type === type && row.fn === fn) listeners.delete(row)
        return remove.call(this, type, fn, options)
      }
      const studio = new Studio(canvas, renderer, () => {})
      await Promise.resolve()
      const runtime = studio.engine
      const snapshots = []
      // Keep the first mismatch per world, without retaining every frame
      // or issuing a second draw for a failure that may be intermittent.
      const evidence = new Map()
      const baselineImages = new Map()
      const counts = () => ({
        callbacks: raf.size,
        hostCallbacks: [...raf.values()].filter((callback) => callback === studio.tick).length,
        observers: observers.size,
        workers: workers.size,
        listeners: [...listeners].map((r) => r.type).sort(),
      })
      async function render(index) {
        runtime.seekFrame(index)
        runtime.draw()
        const b = await new Promise((resolve) => canvas.toBlob(resolve))
        const hash = await crypto.subtle.digest('SHA-256', await b.arrayBuffer())
        return {
          image: b,
          hash: [...new Uint8Array(hash)].map((n) => n.toString(16).padStart(2, '0')).join(''),
        }
      }
      const ids = Object.keys(catalog).sort()
      const source = (id) => {
        const w = JSON.parse(catalog[id])
        Object.assign(w.render, { terrainCells: 128, resolution: 0.5 })
        return JSON.stringify(w)
      }
      const load = (id) => studio.load(id, { override: source(id) })
      // Rapid switches must synchronously abort the superseded worker.
      const superseded = await Promise.all(ids.map(load))
      // Three r187 starts its internal frame clock on first render.
      // Count it separately from the one callback that drives the host.
      await new Promise(request)
      const baseline = raf.size
      for (let i = 0; i < cycles; i++)
        for (const name of ids) {
          if (!(await load(name))) throw Error(studio.error || 'load')
          await new Promise(request)
          const a = await render(72)
          const b = await render(192)
          const c = await render(72)
          await renderer.submitted()
          snapshots.push({
            name,
            ...counts(),
            memory: renderer.memory,
            hash: a.hash,
            changed: a.hash !== b.hash,
            repeat: a.hash === c.hash,
          })
          if (i === 1) baselineImages.set(name, a)
          const reference = baselineImages.get(name)
          if (!evidence.has(name)) {
            if (a.hash !== c.hash) evidence.set(name, { cycle: i, reason: 'seek', first: a, second: c })
            else if (i >= 2 && reference.hash !== a.hash)
              evidence.set(name, { cycle: i, reason: 'reload', first: reference, second: a })
          }
        }
      const final = load(ids[0])
      const closing = studio.dispose()
      const interrupted = await final
      await closing
      await new Promise(request)
      const failures = []
      async function encode({ image, hash }) {
        const reader = new FileReader()
        const png = await new Promise((resolve, reject) => {
          reader.onload = () => resolve(reader.result.split(',')[1])
          reader.onerror = () => reject(reader.error)
          reader.readAsDataURL(image)
        })
        return { png, hash }
      }
      for (const [name, { cycle, reason, first, second }] of evidence)
        failures.push({ name, cycle, reason, first: await encode(first), second: await encode(second) })
      return {
        device: renderer.device,
        cycles,
        baseline,
        worlds: ids.length,
        superseded,
        interrupted,
        launched,
        peak,
        snapshots,
        failures,
        after: counts(),
      }
    },
    { gl: process.env.GL === '1', cycles },
  )
  for (const failure of report.failures) {
    const images = []
    for (const key of ['first', 'second']) {
      const record = failure[key]
      const bytes = Buffer.from(record.png, 'base64')
      delete record.png
      record.file = failure.name + '-' + failure.reason + '-' + key + '.png'
      await writeFile(output + '/' + record.file, bytes)
      images.push(bytes)
    }
    failure.difference = measureRGB(...images)
  }
  await writeFile(
    output + '/results.json',
    JSON.stringify({ ...report, browser: browser.version() }, null, 2) + '\n',
  )
  console.table(
    report.snapshots.map(({ name, memory, callbacks, listeners, workers, hash }) => ({
      name,
      geometries: memory.geometries,
      textures: memory.textures,
      attributes: memory.attributes,
      uniforms: memory.uniformBuffers,
      total: memory.total,
      callbacks,
      listeners: listeners.length,
      workers,
      hash: hash.slice(0, 10),
    })),
  )
  console.log(
    report.device.api,
    report.device.name,
    'workers',
    report.launched,
    'peak',
    report.peak,
    'after dispose',
    report.after,
  )
  assert.deepEqual(errors, [])
  assert.deepEqual(
    report.superseded,
    Array.from({ length: report.worlds }, (_, i) => i === report.worlds - 1),
  )
  assert.equal(report.interrupted, false)
  assert.equal(report.peak, 1)
  assert.equal(report.launched, (cycles + 1) * report.worlds + 1)
  assert.equal(liveWorkers.size, 0)
  assert.deepEqual(report.after, {
    hostCallbacks: 0,
    callbacks: 0,
    observers: 0,
    workers: 0,
    listeners: [],
  })
  for (const [i, row] of report.snapshots.entries()) {
    assert.ok(row.changed && row.repeat, 'Time evaluation changed a previously rendered frame')
    assert.equal(row.observers, 1)
    assert.equal(row.callbacks, report.baseline)
    assert.equal(row.hostCallbacks, 1)
    assert.equal(row.workers, 0)
    assert.ok(row.listeners.length > 8)
    if (i >= 2 * report.worlds)
      assert.deepEqual(
        row,
        report.snapshots[report.worlds + (i % report.worlds)],
        'Resource count or pixel hash drifted after warmup',
      )
  }
})
