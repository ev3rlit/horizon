// This measures the editor sphere independently of the whole-scene acceptance run.
import assert from 'node:assert/strict'
import { run, settle } from './launch.mjs'
// The default keeps the original roughness workload. The optional run
// changes one of the four detail controls at a time on the requested material.
const micro = process.argv[2] === '--microstructure'
const material = micro ? process.argv[3] : 'concrete_wall_005'
assert.ok(typeof material === 'string' && /^[a-z0-9_-]+$/.test(material))
const p95 = (a) => [...a].sort((a, b) => a - b)[Math.ceil(a.length * 0.95) - 1]
await run(async ({ open, save }) => {
  const page = await open(1920, 1080, '&sample=material-sphere&material=' + material)
  const ready = () =>
    page.waitForFunction(
      () =>
        document.querySelector('canvas[data-size="2048"][data-presented][data-drawn-size="2048"]') &&
        !document.querySelector('.ms-spin'),
      null,
      { timeout: 90000 },
    )
  await ready()
  await settle(page)
  const api = await page.locator('.ms-stage canvas').getAttribute('data-api')
  assert.equal(api, process.env.GL ? 'WebGL 2' : 'WebGPU')
  const observations = []
  for (let run = 0; run < 3; run++) {
    if (run) {
      await page.reload()
      await ready()
      await settle(page)
    }
    assert.equal(await page.locator('.ms-item[aria-pressed=true]').getAttribute('aria-label'), material)
    const metrics = await page.evaluate(async (micro) => {
      const canvas = document.querySelector('.ms-stage canvas')
      const controls = micro
        ? Array.from(document.querySelectorAll('.ms-micro input[type=range]'))
        : [document.querySelector('input[aria-label="거칠기"]')]
      if (controls.length !== (micro ? 4 : 1)) throw Error('unexpected controls')
      const initial = controls.map((x) => x.valueAsNumber)
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
      const tick = () => new Promise((resolve) => requestAnimationFrame(resolve))
      const firstLoad = performance.now()
      const frames = []
      let prev = await tick()
      for (let i = -120; i < 600; i++) {
        if (i >= 120 && i < 360)
          canvas.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
        if (i >= 360 && i < 480)
          canvas.dispatchEvent(
            new WheelEvent('wheel', { deltaY: i < 420 ? -7 : 7, cancelable: true, bubbles: true }),
          )
        if (i >= 480)
          canvas.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }))
        const now = await tick()
        if (i >= 0) frames.push(now - prev)
        prev = now
      }
      await tick()
      await tick()
      const edits = []
      for (let i = 0; i < 30; i++) {
        // Set each strength before touching its spacing, including initially disabled layers.
        const index = micro ? [0, 2, 1, 3][i % 4] : 0
        const control = controls[index]
        const before = controls.map((x) => x.valueAsNumber)
        const fraction = (0.24 + ((i * 17) % 53) / 100).toFixed(2)
        const at = (x) => Number(control.min) + x * (Number(control.max) - Number(control.min))
        let value = micro ? String(at(Number(fraction))) : fraction
        if (micro && Math.abs(Number(value) - before[index]) < Number(control.step))
          value = String(at(0.87))
        const start = performance.now(),
          revision = Number(canvas.dataset.presented)
        set.call(control, value)
        const wanted = control.valueAsNumber
        if (micro && before[index] === wanted) throw Error('repeated input ' + i)
        control.dispatchEvent(new Event('input', { bubbles: true }))
        control.dispatchEvent(new Event('change', { bubbles: true }))
        let first = null,
          firstSize,
          seen = false
        for (;;) {
          await tick()
          const elapsed = performance.now() - start
          if (elapsed > 60000 || document.querySelector('.ms-stage [role=alert]'))
            throw Error('edit incomplete ' + i)
          seen ||= !!document.querySelector('.ms-spin')
          if (Number(canvas.dataset.presented) === revision) continue
          if (first == null) {
            first = elapsed
            firstSize = Number(canvas.dataset.drawnSize)
          }
          if (
            !document.querySelector('.ms-spin') &&
            canvas.dataset.size === '2048' &&
            canvas.dataset.drawnSize === '2048'
          ) {
            if (!micro && !seen && Number(control.value) !== Number(value))
              throw Error('input not applied')
            const detail = micro && {
              index,
              wanted,
              firstSize,
              values: controls.map((x) => x.valueAsNumber),
              beforeRevision: revision,
              afterRevision: Number(canvas.dataset.presented),
            }
            if (
              micro &&
              detail.values.some((n, j) => Math.abs(n - (j === index ? wanted : before[j])) > 1e-8)
            )
              throw Error('unexpected edit ' + i)
            edits.push({ value, first, complete: elapsed, backend: canvas.dataset.bake, ...detail })
            break
          }
        }
        await tick()
      }
      return {
        firstLoad,
        frames,
        edits,
        ...(micro && { initial, labels: controls.map((x) => x.getAttribute('aria-label')) }),
      }
    }, micro)
    assert.equal(metrics.edits.length, 30)
    assert.ok(metrics.edits.every((e) => e.backend === (api === 'WebGPU' ? 'webgpu' : 'webgl2')))
    const summary = {
      frame: p95(metrics.frames),
      first: p95(metrics.edits.map((e) => e.first)),
      complete: p95(metrics.edits.map((e) => e.complete)),
    }
    observations.push({ ...metrics, summary })
    console.log('run', run + 1, JSON.stringify(summary))
    await save('latency', {
      api,
      case: material + '/sphere/1920x1080/' + (micro ? 'microstructure' : 'roughness'),
      observations,
    })
  }
})
