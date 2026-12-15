import { browserTest } from './browser.mjs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import os from 'node:os'
import assert from 'node:assert/strict'

const env = process.env
const { version } = JSON.parse(await readFile('package.json', 'utf8'))
const ranges = process.argv.includes('--ranges')
const output = env.OUT ?? (ranges ? 'artifacts/ranges-profile' : 'artifacts/profile')
await mkdir(output, { recursive: true })
const width = Number(env.WIDTH ?? 1920),
  height = Number(env.HEIGHT ?? 800)
const frames = Number(env.FRAMES ?? 24),
  warmup = Number(env.WARMUP ?? 6)
const queryCount = Number(env.QUERIES ?? 4)
const first = Number(env.FIRST ?? 0)
const stride = Number(env.STRIDE ?? 24)
for (const n of [width, height, frames, warmup, queryCount, first, stride])
  assert.ok(Number.isSafeInteger(n) && n >= 0)
assert.ok(
  width >= 240 &&
    height >= 100 &&
    frames > 0 &&
    stride > 0 &&
    Number.isSafeInteger(first + (frames - 1) * stride),
)
const variants = (
  env.CASES ??
  (ranges
    ? 'base,draft,native,cover-off,rocks-full,shadows-off,air-off,instances-half,contact-off,base'
    : 'base,half,air-off,shadows-off,instances-half,contact-off,reflection-off,bloom-off,cells-192')
).split(',')
const ids = (env.WORLDS ?? (ranges ? '06-skye,07-wadi-rum' : '00-rime,01-boreal')).split(',')
let revision = env.ASTRA_REVISION
if (!revision) {
  try {
    revision = execFileSync('git', ['rev-parse', '--short=12', 'HEAD'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim()
  } catch {}
}
const system = {
  version,
  revision,
  os: os.type() + ' ' + os.release() + ' ' + os.arch(),
  cpu: os.cpus()[0]?.model,
  cores: os.availableParallelism(),
  ram: os.totalmem(),
  power: env.POWER_STATE ?? 'unknown',
  browser: undefined,
  emulated: env.TEST_SWIFTSHADER_WEBGPU === '1',
}
if (process.platform === 'darwin') {
  system.hardware = execFileSync('sysctl', ['-n', 'hw.model'], { encoding: 'utf8' }).trim()
  system.os += ' ' + execFileSync('sw_vers', ['-productVersion'], { encoding: 'utf8' }).trim()
  if (!env.POWER_STATE)
    system.power = execFileSync('pmset', ['-g', 'batt'], { encoding: 'utf8' }).split('\n')[0]
}
const stats = (values) => {
  if (!values.length) return null
  const samples = [...values].sort((a, b) => a - b)
  const p = (q) => samples[Math.ceil(samples.length * q) - 1]
  return {
    mean: samples.reduce((a, b) => a + b, 0) / samples.length,
    p50: p(0.5),
    p95: p(0.95),
    max: samples.at(-1),
  }
}
const options = {
  width,
  height,
  frames,
  warmup,
  queryCount,
  first,
  stride,
  gl: env.GL === '1',
  reversed: env.STANDARD_DEPTH !== '1',
  variants,
  ids,
}
await browserTest(async (browser, url) => {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error' || /GPUValidationError|GL_INVALID|shader error/i.test(m.text()))
      errors.push(m.text().slice(0, 400))
    if (m.type() === 'warning' && /Timestamp|query/i.test(m.text())) console.warn(m.text().slice(0, 200))
  })
  system.browser = browser.version()
  await page.goto(url + '/tests/bench.html')
  const { device, initMs } = await page.evaluate(async ({ width, height, gl, reversed }) => {
    const { ThreeRenderer } = await import('/src/three/renderer.ts')
    const { Runtime } = await import('/src/engine/runtime.ts')
    const { frameIndex } = await import('/src/engine/shot.ts')
    const { limits } = await import('/src/engine/limits.ts')
    const { generate } = await import('/src/host/worker.ts')
    const { catalog } = await import('/src/host/catalog.ts')
    const { hasScans } = await import('/src/three/scan-pack.ts')
    const canvas = document.querySelector('canvas')
    const start = performance.now()
    const renderer = await ThreeRenderer.create(canvas, gl, reversed)
    renderer.resize(width, height)
    const runtime = new Runtime(renderer, async (w, signal) => {
      const t = performance.now()
      const data = await generate(w, signal)
      window.compileMs = performance.now() - t
      // Synthetic density probe only. Halve the submitted instances while
      // retaining exactly the same surface, shadow settings and camera.
      if (window.reduceInstances) {
        data.sections = data.sections.filter((_, i) => i % 2 === 0)
        data.plants = data.plants.filter((_, i) => i % 2 === 0)
        data.rocks = data.rocks.filter((_, i) => i % 2 === 0)
      }
      window.density = {
        plants: data.plants.length,
        rocks: data.rocks.length,
        sections: data.sections.length,
      }
      return data
    })
    Object.assign(window, { canvas, renderer, runtime, catalog, frameIndex, limits, hasScans })
    return { device: renderer.device, initMs: performance.now() - start }
  }, options)
  if (env.NATIVE_GPU === '1') {
    assert.ok(
      !device.software && !device.fallback && !system.emulated && device.name !== '기기 이름 비공개',
      'Hardware profile requires an actual adapter.',
    )
    if (!options.gl) assert.equal(device.api, 'WebGPU')
  }
  if (system.emulated && !options.gl) assert.ok(device.software && device.api === 'WebGPU')
  const results = []
  options.timing = !device.timestamp
    ? 'unavailable'
    : device.api === 'WebGPU'
      ? 'queue-span'
      : 'pass-sum'
  const report = { system, device, initMs, options, results }
  console.log(system, device.api, device.name, 'timer', device.timestamp)
  for (const id of ids)
    for (const variant of variants) {
      if (
        variant === 'reflection-off' &&
        !(await page.evaluate((id) => !!JSON.parse(catalog[id + '.json']).water, id))
      )
        continue
      if (
        variant === 'volume-off' &&
        !(await page.evaluate(
          (id) => JSON.parse(catalog[id + '.json']).terrain.profile === 'tundra',
          id,
        ))
      )
        continue
      if (
        variant === 'contact-off' &&
        !(await page.evaluate((id) => !!JSON.parse(catalog[id + '.json']).rocks?.length, id))
      )
        continue
      if (
        variant === 'shore-off' &&
        !(await page.evaluate((id) => JSON.parse(catalog[id + '.json']).water?.shoreDepth != null, id))
      )
        continue
      assert.ok(
        [
          'base',
          'half',
          'draft',
          'native',
          'cover-off',
          'rocks-full',
          'rocks-compact',
          'scans-off',
          'scarps-off',
          'volume-on',
          'volume-off',
          'air-off',
          'shadows-off',
          'instances-half',
          'contact-off',
          'shore-off',
          'reflection-off',
          'bloom-off',
          'cells-192',
        ].includes(variant),
      )
      const result = await page.evaluate(
        async ({ id, variant, frames, warmup, queryCount, first, stride }) => {
          const w = JSON.parse(catalog[id + '.json'])
          if (first + (frames - 1) * stride > frameIndex(w.camera.at(-1).at))
            throw Error('카메라 경로보다 긴 프로파일입니다.')
          const pass = {
            'volume-off': 'volume',
            'air-off': 'atmosphere',
            'contact-off': 'contactShadows',
            'reflection-off': 'reflections',
            'shadows-off': 'shadows',
            'scans-off': 'scans',
          }[variant]
          if (pass) w.render.passes = { ...w.render.passes, [pass]: false }
          if (variant === 'half')
            w.render.resolution = Math.max(limits.resolution.min, w.render.resolution * 0.5)
          if (variant === 'draft') w.render.resolution = 0.5
          if (variant === 'native') w.render.resolution = 1
          if (variant === 'cover-off') delete w.groundCover
          if (variant === 'rocks-full') w.render.rockDetail = 'full'
          if (variant === 'rocks-compact') w.render.rockDetail = 'compact'
          if (variant === 'scarps-off' && w.terrain.elevation?.piedmont)
            delete w.terrain.elevation.piedmont.scarps
          if (variant === 'volume-on') w.render.passes = { ...w.render.passes, volume: true }
          if (variant === 'bloom-off') w.render.bloom = 0
          if (variant === 'cells-192') w.render.terrainCells = 192
          // Removing the field bypasses blending and both texture lookups.
          // Setting the live uniform to 0 would keep the transparent material.
          if (variant === 'shore-off') delete w.water.shoreDepth
          window.reduceInstances = variant === 'instances-half'
          const start = performance.now()
          await runtime.load(JSON.stringify(w))
          const submitted = performance.now() - start
          const readback = () =>
            new Promise((ok, fail) => canvas.toBlob((b) => (b ? ok() : fail(Error('readback')))))
          const next = () =>
            new Promise((resolve) => requestAnimationFrame(() => resolve(performance.now())))
          await readback()
          const firstPng = performance.now() - start
          const draw = (index) => runtime.draw(runtime.frameAt(index))
          for (let i = 0; i < warmup; i++) {
            await next()
            draw(first + (i % frames) * stride)
          }
          await readback()
          const intervals = [],
            cpu = [],
            complete = [],
            raf = [],
            calls = [],
            triangles = []
          let previous = await next()
          for (let i = 0; i < frames; i++) {
            const t = performance.now()
            draw(first + i * stride)
            cpu.push(performance.now() - t)
            calls.push(renderer.stats.calls)
            triangles.push(renderer.stats.triangles)
            // One frame in flight. Keep requestAnimationFrame cadence if
            // faster than refresh, otherwise wait for this GPU submission.
            const [callback, ready] = await Promise.all([
              next(),
              renderer.submitted().then(() => performance.now()),
            ])
            complete.push(ready - t)
            raf.push(callback - t)
            const now = performance.now()
            intervals.push(now - previous)
            previous = now
          }
          const stats = renderer.stats
          const begin = performance.now()
          await readback()
          const drainAndPng = performance.now() - begin
          // Instrument separately. Resolving a query inside the loop changes
          // back pressure and artificially lowers the throughput being measured.
          const gpu = []
          if (renderer.timer.supported)
            for (let i = 0; i < queryCount; i++) {
              await next()
              const t = await renderer.timer.sample(() =>
                draw(first + stride * Math.floor(((frames - 1) * i) / Math.max(1, queryCount - 1))),
              )
              if (t !== null) gpu.push(t)
            }
          return {
            id,
            variant,
            seed: w.seed,
            scans: hasScans(w),
            memoryBytes: renderer.memory.total,
            shoreDepth: w.water?.shoreDepth ?? null,
            groundCover: w.groundCover ?? null,
            render: w.render,
            width: canvas.width,
            height: canvas.height,
            density,
            compileMs,
            submitted,
            firstPng,
            drainAndPng,
            intervals,
            complete,
            raf,
            cpu,
            calls,
            triangles,
            stats,
            gpu,
          }
        },
        { id, variant, frames, warmup, queryCount, first, stride },
      )
      assert.ok(result.calls.every((c) => c > 0))
      assert.ok(result.intervals.every((t) => t > 0 && Number.isFinite(t)))
      assert.equal(result.width, Math.round(width * result.render.resolution))
      assert.equal(result.height, Math.round(height * result.render.resolution))
      result.summary = {
        frame: stats(result.intervals),
        complete: stats(result.complete),
        cpu: stats(result.cpu),
        gpu: stats(result.gpu),
      }
      result.summary.fps = 1000 / result.summary.frame.mean
      results.push(result)
      await writeFile(output + '/results.json', JSON.stringify(report, null, 2) + '\n')
      const { frame, cpu, gpu, fps } = result.summary
      console.log(
        id,
        variant,
        frame.p50.toFixed(1),
        frame.p95.toFixed(1),
        fps.toFixed(2),
        'fps · CPU',
        cpu.p50.toFixed(2),
        'GPU',
        gpu?.p50.toFixed(2) ?? 'n/a',
        'calls',
        result.stats.calls,
      )
      assert.deepEqual(errors, [])
    }
  await page.evaluate(() => runtime.dispose())
  assert.deepEqual(errors, [])
})
