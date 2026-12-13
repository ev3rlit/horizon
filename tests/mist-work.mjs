// Isolate the cost of skipping four humidity/lighting estimates for a ray
// with zero optical mass. This fixture changes only the local test server.
import { browserTest } from './browser.mjs'
import { mkdir, writeFile, readFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import os from 'node:os'
import { compare } from './pixels.mjs'

const out = process.env.OUT ?? 'artifacts/mist-work'
const hash = (b) => createHash('sha256').update(b).digest('hex')
const fixture = {
  name: 'zero-mass-test',
  enforce: 'pre',
  transform(source, id) {
    if (!id.endsWith('/src/three/weather.ts')) return
    const original = '  function lowMist(base: V3, length: Scalar, end: V3) {'
    const limit = '  // Restrict front-to-back'
    const start = source.indexOf(original)
    const end = source.indexOf(limit)
    assert.ok(start > 0 && end > start)
    const fn = source.slice(start, end)
    const mass = '    const mass = path.weight.mul(length)'
    const result = '    return mix(cloud, base, exp(tau.negate()))'
    for (const s of [original, mass, result]) assert.equal(fn.split(s).length, 2)
    const measured = fn
      .replace(
        original,
        original +
          `
    if (!window.mistCandidate) {
      window.mistVariant='reference'
      return regularMist(base,length,end)
    }
    window.mistVariant='skip'
    return Fn(() => {`,
      )
      .replace(
        mass,
        mass +
          `
    const pixel=base.toVar()
    If(mass.greaterThan(0).and(layerSetting.z.greaterThan(0)), () => {`,
      )
      .replace(
        result,
        `    pixel.assign(mix(cloud, pixel, exp(tau.negate())))
    })
    return pixel
    })()`,
      )
    return (
      source.slice(0, start) +
      fn.replace('function lowMist', 'function regularMist') +
      measured +
      source.slice(end)
    )
  },
}
const { version } = JSON.parse(await readFile('package.json', 'utf8'))
const opts = {
  width: Number(process.env.WIDTH ?? 960),
  height: Number(process.env.HEIGHT ?? 400),
  count: Number(process.env.FRAMES ?? 8),
  gl: process.env.GL === '1',
  worlds: (process.env.WORLDS ?? '03-krossa,04-stokksnes,05-landmannalaugar').split(','),
  order: process.argv.includes('--pair')
    ? ['reference', 'skip']
    : ['reference', 'skip', 'skip', 'reference'],
}
for (const v of [opts.width, opts.height, opts.count]) assert.ok(Number.isSafeInteger(v) && v >= 4)
assert.ok(opts.count <= 24)
const samples = Array.from({ length: opts.count }, (_, i) => Math.floor((i * 720) / opts.count))
await mkdir(out, { recursive: true })
const system = {
  version,
  benchmark: hash(await readFile(new URL(import.meta.url))),
  weather: hash(await readFile('src/three/weather.ts')),
  mist: hash(await readFile('src/three/mist.ts')),
  cpu: os.cpus()[0].model,
  cores: os.availableParallelism(),
  os: [os.type(), os.release(), os.arch()].join(' '),
  power: process.env.POWER_STATE ?? 'unknown',
}
const stats = (values) => {
  const sorted = values.toSorted((a, b) => a - b)
  const q = (p) => sorted[Math.ceil(p * values.length) - 1]
  return { mean: values.reduce((a, b) => a + b, 0) / values.length, p50: q(0.5), p95: q(0.95) }
}
await browserTest(
  async (browser, url) => {
    const page = await browser.newPage({
      viewport: { width: opts.width, height: opts.height },
      deviceScaleFactor: 1,
    })
    const errors = []
    page.on('pageerror', (err) => errors.push(err.message))
    page.on('console', (m) => {
      if (m.type() === 'error' || /GPUValidationError|GL_INVALID|shader error/i.test(m.text())) {
        errors.push(m.text().slice(0, 500))
        console.warn(errors.at(-1))
      }
    })
    await page.goto(url + '/tests/bench.html')
    const device = await page.evaluate(async (gl) => {
      const { ThreeRenderer } = await import('/src/three/renderer.ts')
      const { Runtime } = await import('/src/engine/index.ts')
      const { generate } = await import('/src/host/worker.ts')
      const { catalog } = await import('/src/host/catalog.ts')
      const canvas = document.querySelector('canvas')
      const renderer = await ThreeRenderer.create(canvas, gl)
      renderer.resize(innerWidth, innerHeight)
      const runtime = new Runtime(renderer, generate)
      Object.assign(window, { canvas, runtime, renderer, catalog })
      return renderer.device
    }, opts.gl)
    if (process.env.NATIVE_GPU === '1') assert.ok(!device.software && !device.fallback)
    if (process.env.TEST_SWIFTSHADER_WEBGPU === '1') assert.equal(device.api, 'WebGPU')
    if (opts.gl) assert.equal(device.api, 'WebGL 2')
    const report = { system, options: opts, samples, device, browser: browser.version(), worlds: [] }
    const save = () => writeFile(join(out, 'results.json'), JSON.stringify(report, null, 2) + '\n')
    console.log(device.api, device.name)
    for (const id of opts.worlds) {
      assert.match(id, /^[\w-]+$/)
      const src = await readFile('worlds/' + id + '.json')
      const entry = { id, sha256: hash(src), runs: [] }
      report.worlds.push(entry)
      const originals = []
      for (const mode of opts.order) {
        const run = await page.evaluate(
          async ({ id, mode, samples }) => {
            window.mistVariant = null
            window.mistCandidate = mode === 'skip'
            const text = catalog[id + '.json']
            const world = JSON.parse(text)
            if (
              world.terrain.profile !== 'tundra' ||
              world.render.passes?.volume === false ||
              world.render.passes?.atmosphere === false
            )
              throw Error('안개층과 대기를 켠 툰드라 월드를 사용하세요.')
            await runtime.load(text)
            const draw = (f) => runtime.draw(runtime.frameAt(f))
            const capture = (f) => {
              draw(f)
              return canvas.toDataURL().split(',')[1]
            }
            const warmup = [0, 240, 720]
            const images = warmup.map(capture)
            const wait = () => new Promise((ok) => requestAnimationFrame(() => ok()))
            await renderer.submitted()
            await wait()
            const frames = []
            for (const frame of samples) {
              const start = performance.now()
              draw(frame)
              const cpu = performance.now() - start
              const { triangles, calls } = renderer.stats
              await Promise.all([renderer.submitted(), wait()])
              frames.push({ frame, interval: performance.now() - start, cpu, triangles, calls })
            }
            const clear = structuredClone(world)
            clear.environment.mist = { height: 0, radius: 12, density: 0 }
            if (!runtime.update(JSON.stringify(clear))) throw Error('안개 유니폼을 바꿀 수 없습니다.')
            images.push(capture(0))
            return {
              mode: window.mistVariant,
              width: canvas.width,
              height: canvas.height,
              frames,
              images,
            }
          },
          { id, mode, samples },
        )
        assert.deepEqual(errors, [])
        assert.equal(run.mode, mode)
        assert.deepEqual([run.width, run.height], [opts.width, opts.height])
        run.images = run.images.map((base64, i) => {
          const png = Buffer.from(base64, 'base64')
          originals[i] ??= png
          return {
            frame: [0, 240, 720, 0][i],
            clear: i === 3,
            sha256: hash(png),
            difference: compare(originals[i], png),
          }
        })
        assert.notEqual(run.images[0].sha256, run.images[3].sha256)
        if (entry.runs.length) {
          const geometry = (s) => s.frames.map(({ calls, triangles }) => [calls, triangles])
          assert.deepEqual(geometry(run), geometry(entry.runs[0]))
        }
        run.frame = stats(run.frames.map((x) => x.interval))
        run.cpu = stats(run.frames.map((x) => x.cpu))
        entry.runs.push(run)
        console.log(
          id,
          mode,
          run.frame.p50.toFixed(1),
          run.frame.p95.toFixed(1),
          'ms',
          'max',
          run.images.map((x) => x.difference.max),
        )
        await save()
      }
      const meanAt = (mode, i) =>
        stats(entry.runs.filter((r) => r.mode === mode).map((r) => r.frames[i].interval)).mean
      const change = samples.map((_, i) => 100 * (meanAt('skip', i) / meanAt('reference', i) - 1))
      entry.changePercent = {
        byPose: change,
        ...stats(change),
        faster: change.filter((v) => v < 0).length,
      }
      console.log(id, entry.changePercent)
      await save()
    }
    await page.evaluate(() => runtime.dispose())
    assert.deepEqual(errors, [])
  },
  [fixture],
)
