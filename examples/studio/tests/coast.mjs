import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { browserTest } from './browser.mjs'
import { prepareStudy } from './matterhorn-rock-media.mjs'
import { coastFilm } from './coast-media.mjs'
import { measureRGB } from '../../../tests/pixels.mjs'

const gl = process.argv.includes('--gl')
const config = (key, df) => process.argv.find((a) => a.startsWith('--' + key + '='))?.split('=')[1] ?? df
const width = Number(config('width', '1280')),
  height = Number(config('height', Math.round((width * 9) / 16)))
const output = config('out', 'artifacts/coast/' + (gl ? 'gl' : 'gpu'))
const variants = config('modes', 'main').split(',')
const views = config('views', 'strand,gate,swash,shingle,inlet,return,needles,reef').split(',')
const quality = Number(config('error', '0'))
const steps = Number(config('frames', '0'))
const flight = Number(config('travel', '0'))
const film = process.argv.includes('--film')
const stride = Number(config('stride', '1'))
const software = process.env.SOFTWARE_GPU === '1'
const allowProxy = process.argv.includes('--proxy')
const argumentsUsed = process.argv.slice(2)
assert.ok(Number.isInteger(stride) && stride >= 1 && 720 % stride === 0)
assert.ok(Number.isInteger(steps) && steps >= 0 && Number.isInteger(flight) && flight >= 0)
const poses = config('poses') ? JSON.parse(await readFile(config('poses'), 'utf8')) : []
await mkdir(output, { recursive: true })
await browserTest(async (browser, url) => {
  for (const mode of variants) {
    assert.ok(
      [
        'main',
        'calm',
        'fixed',
        'full',
        'clusters',
        'A',
        'B',
        'C',
        'D',
        'clay',
        'low',
        'clayA',
        'lowA',
      ].includes(mode),
      'Unknown mode ' + mode,
    )
    const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 })
    const errors = []
    const requests = { ranges: 0, partial: 0, bytes: 0 }
    page.on('pageerror', (e) => {
      errors.push(e.message)
      console.error(e.stack?.slice(0, 1200))
    })
    page.on('console', (m) => {
      if (
        m.type() === 'error' ||
        /TSL:|GPUValidationError|shader error|Invalid ShaderModule|invalid bind group/i.test(m.text())
      ) {
        if (errors.length < 6) console.error(m.text().slice(0, 980))
        errors.push(m.text().slice(0, 240))
      } else if (m.text().startsWith('[coast]') || m.type() === 'warning')
        console.log(m.text().slice(0, 330))
    })
    page.on('response', (r) => {
      if (!/\.avg\b/.test(r.url()) || !r.request().headers().range) return
      requests.ranges++
      if (r.status() === 206) requests.partial++
      requests.bytes += Number(r.headers()['content-length'] ?? 0)
    })
    await prepareStudy(page, 'native')
    await page.bringToFront()
    await page.goto(url + '/examples/studio/tests/bench.html')
    const deadline = setTimeout(
      () => {
        console.error('Render timeout', mode)
        void page.close()
      },
      film ? 900000 : 240000,
    )
    try {
      const init = await page.evaluate(
        async ({ mode, width, height, gl, first, quality, poses }) => {
          const { ThreeRenderer } = await import('/src/three/renderer.ts')
          const { Runtime } = await import('/packages/engine/src/index.ts')
          const { generate } = await import('/src/host/worker.ts')
          const { catalog } = await import('/examples/studio/host/catalog.ts')
          const canvas = document.querySelector('canvas')
          const gpu = await ThreeRenderer.create(canvas, gl, true)
          console.log('[coast]', mode, gpu.device.api)
          gpu.resize(width, height)
          const w = JSON.parse(catalog['10-brimvik.json'])
          if (poses.length) w.bookmarks.push(...poses)
          const engine = new Runtime(gpu, generate)
          if (mode.startsWith('low') || mode.startsWith('clay')) {
            w.render.coast = { surfaces: mode.startsWith('low') ? 'low' : 'clay' }
            if (mode.endsWith('A'))
              Object.assign(w.render.coast, { outcrops: false, shingle: false, sunlight: false })
          }
          if (mode === 'fixed' || mode === 'full') w.render.coast = { geometry: mode }
          if (mode === 'clusters') w.render.virtualGeometry.debug = true
          if (mode === 'calm') w.render.coast = { surf: false }
          if (mode === 'A' || mode === 'B' || mode === 'C' || mode === 'D') {
            const geo = mode === 'B' || mode === 'D'
            const light = mode === 'C' || mode === 'D'
            w.render.coast = { outcrops: geo, shingle: geo, sunlight: light }
          }
          if (quality) w.render.rockPixelError = quality
          const t = performance.now()
          if (!(await engine.load(JSON.stringify(w), { bookmark: first }))) throw Error('load cancelled')
          await gpu.submitted()
          console.log('[coast] loaded', Math.round(performance.now() - t))
          async function settle() {
            for (let i = 0; i < 180; i++) {
              engine.draw()
              await gpu.submitted()
              const stats = gpu.coastStats
              if (stats.failed) throw Error('Failed geometry request ' + JSON.stringify(stats))
              if (i >= 2 && !stats.pending) return i + 1
              await new Promise(requestAnimationFrame)
            }
            throw Error('stream timeout ' + JSON.stringify(gpu.coastStats))
          }
          window.coast = { gpu, engine, settle, canvas }
          return {
            device: gpu.device,
            render: w.render,
            firstMs: performance.now() - t,
            vegetation: gpu.treeCount,
            camera: w.camera,
            bookmarks: w.bookmarks,
            maps: window.loadedMaps,
          }
        },
        { mode, width, height, gl, first: views[0], quality, poses },
      )
      assert.equal(init.device.api, gl ? 'WebGL 2' : 'WebGPU')
      assert.equal(init.vegetation, 0)
      if (!software) assert.equal(init.device.software, false)
      const bare = init.render.coast?.outcrops === false
      const clay = init.render.coast?.surfaces === 'clay'
      const maps = init.maps.filter(([key]) =>
        key.startsWith('/examples/studio/assets/coast/generated/'),
      )
      if (!allowProxy)
        assert.equal(maps.length, clay ? 0 : bare ? 9 : 24, 'Check the local Megascans build')
      if (mode.startsWith('low')) assert.ok(maps.every(([, x, y]) => Math.max(x, y) <= 256))
      if (!allowProxy && !bare) assert.ok(requests.ranges > 0)
      const records = []
      for (const mark of views) {
        const { png, ...report } = await page.evaluate(
          async ({ mark, steps }) => {
            const { gpu, engine, settle, canvas } = window.coast
            if (!engine.recall(mark)) throw Error('Unknown bookmark ' + mark)
            const draws = await settle()
            const timings = [],
              queries = [],
              submission = []
            if (steps > 0)
              for (let i = 0; i < 8; i++) {
                engine.draw()
                await gpu.submitted()
              }
            for (let i = 0; i < steps; i++) {
              const t = performance.now()
              engine.draw()
              submission.push(performance.now() - t)
              await gpu.submitted()
              timings.push(performance.now() - t)
            }
            if (steps && gpu.timer.supported)
              for (let i = 0; i < Math.min(steps, 14); i++) {
                const ms = await gpu.timer.sample(() => engine.draw())
                if (ms !== null) queries.push(ms)
              }
            engine.draw()
            const png = canvas.toDataURL('image/png')
            await gpu.submitted()
            return {
              mark,
              draws,
              stats: gpu.coastStats,
              draw: gpu.stats,
              png,
              timings,
              queries,
              submission,
            }
          },
          { mark, steps },
        )
        const data = Buffer.from(png.split(',')[1], 'base64')
        const { width: w, height: h, sigma } = measureRGB(data, data)
        assert.ok(sigma > 9, 'Blank or low-contrast frame')
        assert.equal(w, width)
        assert.equal(h, height)
        await writeFile(join(output, mode + '-' + mark + '.png'), data)
        const st = report.stats
        console.log(
          mode,
          mark,
          st.visible,
          'rocks',
          st.triangles,
          'faces',
          st.shingle,
          'pebbles',
          st.resident,
          'pages',
          report.draw.calls,
          'calls',
        )
        records.push(report)
        assert.equal(st.failed + st.pending + st.missing, 0)
        if (bare) assert.equal(st.instances + st.shingle + st.formations, 0)
        else {
          assert.ok(st.instances > 1400 && st.triangles > 0)
          if (!allowProxy) assert.ok(st.scans.every((r) => r.mode !== 'proxy'))
          if (mode === 'fixed' || (mode === 'full' && !gl)) assert.equal(st.faces, st.triangles)
          if (!gl && !allowProxy && mode === 'main')
            assert.ok(st.resident > 0 && st.triangles < st.faces)
        }
        if (errors.length) throw Error(errors[0])
      }
      const motion =
        flight > 0
          ? await page.evaluate(async (n) => {
              const { engine, gpu } = window.coast
              const rows = []
              for (let i = 0; i < n; i++) {
                const frame = engine.frameAt(Math.floor((720 * i) / n))
                const start = performance.now()
                engine.draw(frame)
                const submission = performance.now() - start
                await gpu.submitted()
                const wall = performance.now() - start
                const { triangles, pending, failed, missing } = gpu.coastStats
                rows.push({ wall, submission, triangles, pending, failed, missing })
              }
              return rows
            }, flight)
          : undefined
      if (motion) assert.ok(motion.every((v) => !v.failed))
      const movie = film ? await coastFilm(page, output, mode, stride) : undefined
      await page.evaluate(async () => {
        await window.coast.engine.dispose()
      })
      const record = {
        mode,
        width,
        height,
        argumentsUsed,
        ...init,
        requests,
        records,
        errors,
        motion,
        movie,
      }
      await writeFile(join(output, mode + '.json'), JSON.stringify(record, null, 2) + '\n')
      if (requests.ranges) assert.equal(requests.ranges, requests.partial)
      assert.equal(errors.length, 0)
    } finally {
      clearTimeout(deadline)
      await page.close()
    }
  }
})
