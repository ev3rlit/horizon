// "base" always samples triplanar detail. "guard" uses the production
// branch while keeping identical filters. No experimental settings are
// exposed to Studio or to a serialized world.
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import os from 'node:os'
import { browserTest } from './browser.mjs'
import { measureRGB } from './pixels.mjs'
const env = process.env
const root = env.OUT ?? 'artifacts/range-filter'
const viewport = { width: 1920, height: 800 }
const modes = (env.MODES ?? 'base,guard,single,triangle,isotropic,base').split(',')
const ids = ['06-skye', '07-wadi-rum']
const shots = (env.SHOTS ?? '0,102,204,306,408,510,612,714,816,b3,b6,b11').split(',')
const scale = +(env.RESOLUTION ?? 0.75)
const frames = +(env.REPEATS ?? 1)
const gl = env.GL === '1'
assert.ok(scale >= 0.4 && scale <= 1 && Number.isInteger(frames) && frames >= 1)
assert.ok(
  modes[0] === 'base' &&
    modes.every((m) =>
      [
        'base',
        'single',
        'triangle',
        'isotropic',
        'selective',
        'pair',
        'combined',
        'hybrid',
        'guard',
        'guardiso',
        'guardselect',
        'facets',
      ].includes(m),
    ),
)
const hash = (b) => createHash('sha256').update(b).digest('hex')
const log = {
  version: JSON.parse(await readFile('package.json', 'utf8')).version,
  os: os.type() + ' ' + os.release() + ' ' + os.arch(),
  cpu: os.cpus()[0]?.model,
  power: env.POWER_STATE ?? 'unknown',
  cores: os.availableParallelism(),
  viewport,
  scale,
  shots,
  frames,
  modes,
  programs: {},
  runs: [],
}
const plugin = {
  name: 'astra-filter-study',
  enforce: 'pre',
  config() {
    return { server: { hmr: false, watch: null } }
  },
  transform(src, id) {
    const module = id.split('/').at(-1)
    if (
      !id.endsWith('/src/three/' + module) ||
      !['renderer.ts', 'terrain-maps.ts', 'ranges.ts'].includes(module)
    )
      return
    const original = hash(src)
    function replace(find, withString) {
      assert.equal(src.split(find).length, 2)
      src = src.replace(find, withString)
    }
    if (module === 'ranges.ts') {
      replace('const flakes = boulder', 'const flakes = boulder || !window.probe.guarded')
    } else if (module === 'terrain-maps.ts') {
      replace(
        'map.anisotropy = biome ? 2 : 4',
        `
        const original = biome ? 2 : 4
        map.anisotropy = window.probe.aniso === 3 && [stone,wall].includes(url) ? 1 : window.probe.aniso === 1 ? 1 :
          window.probe.aniso === 0 && [fluting,talus,turf,lava].includes(url) ? 1 : original
        window.mapCount++
      `,
      )
    } else {
      src = "import {vec2} from 'three/tsl'\n" + src
      replace(
        'if (contact) scene.add(contact.light, contact.light.target)',
        `
        if (contact) scene.add(contact.light, contact.light.target)
        const select = window.probe.shadow
        const taps=(count,s)=>{
          if(!count)return
          Object.assign(s,{filterNode:({depthTexture,shadowCoord})=>{
            window.filterCount++
            const sample=(u,v)=>texture(depthTexture,shadowCoord.xy.add(vec2(u*s.radius/s.mapSize.x,v*s.radius/s.mapSize.y))).compare(shadowCoord.z)
            if(count===1)return sample(0,0)
            if(count===2)return sample(.412,.29).add(sample(-.412,-.29)).mul(.5)
            return sample(0,-.628).add(sample(-.544,.314)).add(sample(.544,.314)).mul(1/3)
          }})
        }
        if(select){taps(select[0],light.shadow);if(contact)taps(select[1],contact.light.shadow)}
      `,
      )
    }
    log.programs[module] = { original, probe: hash(src) }
    return src
  },
}
const pct = (a, p) => a.toSorted((x, y) => x - y)[Math.ceil(p * a.length) - 1]
await mkdir(root, { recursive: true })
await browserTest(
  async (browser, url) => {
    log.browser = browser.version()
    const errors = []
    for (const [round, mode] of modes.entries()) {
      const page = await browser.newPage({ viewport, deviceScaleFactor: 1 })
      page.on('pageerror', (e) => errors.push(e.message))
      page.on('console', (m) => {
        if (m.type() === 'error' || /GPUValidationError|GL_INVALID|shader error/i.test(m.text()))
          errors.push(m.text().slice(0, 350))
      })
      await page.goto(url + '/tests/bench.html')
      const variant = {
        shadow: { single: [1, 1], triangle: [3, 3], pair: [2, 2], combined: [3, 3], hybrid: [3, 1] }[
          mode
        ],
        guarded: mode.startsWith('guard'),
        aniso:
          mode === 'facets'
            ? 3
            : ['isotropic', 'combined', 'guardiso'].includes(mode)
              ? 1
              : ['selective', 'guardselect'].includes(mode)
                ? 0
                : 2,
      }
      const device = await page.evaluate(
        async ({ gl, probe }) => {
          Object.assign(window, { probe, filterCount: 0, mapCount: 0 })
          const { ThreeRenderer } = await import('/src/three/renderer.ts')
          const { Runtime, evaluate } = await import('/src/engine/index.ts')
          const { generate } = await import('/src/host/worker.ts')
          const canvas = document.querySelector('canvas')
          const renderer = await ThreeRenderer.create(canvas, gl)
          renderer.resize(innerWidth, innerHeight)
          const runtime = new Runtime(renderer, generate)
          Object.assign(window, { canvas, renderer, runtime, evaluate })
          return renderer.device
        },
        { gl, probe: variant },
      )
      if (env.NATIVE_GPU === '1')
        assert.ok(!device.software && !device.fallback && (gl || device.api === 'WebGPU'))
      if (env.TEST_SWIFTSHADER_WEBGPU === '1') assert.equal(device.api, 'WebGPU')
      if (!log.device) log.device = device
      assert.deepEqual(log.device, device)
      const folder = join(root, String(round) + '-' + mode)
      await mkdir(folder, { recursive: true })
      for (const id of ids) {
        const doc = await readFile('worlds/' + id + '.json', 'utf8')
        const samples = []
        const setup = await page.evaluate(
          async ({ doc, scale }) => {
            const w = JSON.parse(doc)
            w.render.resolution = scale
            window.filterCount = window.mapCount = 0
            await runtime.load(JSON.stringify(w))
            await renderer.submitted()
            return { taps: window.filterCount, maps: window.mapCount }
          },
          { doc, scale },
        )
        assert.deepEqual(errors, [])
        assert.ok(setup.maps > 0)
        assert.equal(setup.taps > 0, !!variant.shadow)
        for (const shot of shots) {
          const { encoded, ...data } = await page.evaluate(
            async ({ shot, frames }) => {
              const place = shot.startsWith('b') && runtime.world.bookmarks[+shot.slice(1)]
              const frame = place
                ? evaluate(runtime.world, place.frame / 24, place)
                : runtime.frameAt(+shot)
              runtime.draw(frame)
              await renderer.submitted()
              const elapsed = [],
                submit = []
              for (let i = 0; i < frames; i++) {
                const t = performance.now()
                runtime.draw(frame)
                submit.push(performance.now() - t)
                await renderer.submitted()
                elapsed.push(performance.now() - t)
              }
              // WebGL's default buffer is not preserved across browser frames.
              // Redraw for PNG readback outside all timing intervals.
              runtime.draw(frame)
              const { triangles, calls } = renderer.stats
              return {
                elapsed,
                submit,
                triangles,
                calls,
                width: canvas.width,
                height: canvas.height,
                encoded: canvas.toDataURL('image/png').split(',')[1],
              }
            },
            { shot, frames },
          )
          const bytes = Buffer.from(encoded, 'base64')
          const name = id + '-' + shot + '.png'
          await writeFile(join(folder, name), bytes)
          const base = await readFile(join(root, '0-base', name))
          const delta = measureRGB(base, bytes)
          assert.ok(delta.sigma > 9)
          if (mode === 'base' || mode === 'guard')
            assert.ok(delta.mean <= 0.5 && delta.p99 <= 3, JSON.stringify(delta))
          assert.deepEqual(errors, [])
          samples.push({ shot, ...data, delta, sha256: hash(bytes) })
        }
        const elapsed = samples.flatMap((r) => r.elapsed)
        const summary = {
          p50: pct(elapsed, 0.5),
          p95: pct(elapsed, 0.95),
          maxMean: Math.max(...samples.map((s) => s.delta.mean)),
          maxP99: Math.max(...samples.map((s) => s.delta.p99)),
        }
        log.runs.push({ id, source: hash(doc), round, mode, variant, setup, samples, summary })
        await writeFile(join(root, 'results.json'), JSON.stringify(log, null, 2) + '\n')
        console.log(
          round,
          id,
          mode,
          summary.p50.toFixed(1),
          summary.p95.toFixed(1),
          summary.maxMean.toFixed(4),
          summary.maxP99,
        )
      }
      await page.evaluate(() => runtime.dispose())
      await page.close()
    }
    assert.deepEqual(errors, [])
  },
  [plugin],
)
