import { browserTest } from './browser.mjs'
import { measureRGB } from '../../../tests/pixels.mjs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { cpus } from 'node:os'
import { PNG } from 'pngjs'
import assert from 'node:assert/strict'

const gallery = process.argv.includes('--gallery')
const quick = process.argv.includes('--quick') || gallery
const gl = process.argv.includes('--gl')
const film = process.argv.includes('--movie')
const study = process.argv.includes('--study')
const adaptive = process.argv.includes('--adaptive-materials')
const materials = adaptive || process.argv.includes('--materials')
const cost = process.argv.includes('--cost')
const levels = process.argv.includes('--levels')
const baseline = 'artifacts/matterhorn/pass/webgpu'
const suites = {
  adaptive: {
    active: adaptive,
    order: [
      'empty',
      'virtual',
      'multiscale',
      'auto',
      ...(quick ? [] : ['auto', 'multiscale', 'virtual']),
    ],
  },
  materials: {
    active: materials && !adaptive,
    order: ['empty', 'low', 'virtual', 'multiscale', ...(quick ? [] : ['multiscale', 'virtual'])],
  },
  movie: { active: film, order: ['full', 'virtual'] },
  study: {
    active: study,
    order: ['bare', 'sun', 'empty', 'virtual', 'clayEmpty', 'clay', 'low', 'clusters'],
  },
  levels: { active: levels, order: ['root', 'balanced', 'virtual', 'virtual', 'balanced', 'root'] },
  cost: { active: cost, order: ['empty', 'virtual', 'virtual', 'empty'] },
  webgl: { active: gl, order: ['proxy', 'virtual'] },
  detail: { active: gallery, order: ['full', 'virtual'] },
}
const active = Object.keys(suites).filter((name) => suites[name].active)
assert.ok(active.length <= 1, 'Run each comparison separately')
const out =
  process.env.OUT ?? join('artifacts/matterhorn/pass', active[0] ?? (quick ? 'trial' : 'webgpu'))
const width = gallery ? 2560 : Number(process.env.WIDTH ?? 1280)
const height = (width * 9) / 16
const views = materials
  ? ['grain', 'ledge', 'turn', 'ridge', 'aerial']
  : cost
    ? ['aerial', 'grain', 'pass', 'turn']
    : study || gallery
      ? ['wall', 'pass', 'grain']
      : ['grain', 'ledge', 'wall', 'pass', 'turn', 'ridge', 'aerial']
const order =
  suites[active[0]]?.order ??
  process.env.MODES?.split(',') ??
  (quick
    ? ['empty', 'full', 'virtual']
    : ['empty', 'indexed', 'full', 'virtual', 'virtual', 'full', 'indexed'])
// Compare original PNGs in memory, then save the matching JPEGs after
// the browser has released its temporary files.
const originals = new Map()
const previews = new Map()
const still = (file) => originals.get(file) ?? readFile(file)
const samples = quick ? 4 : 36
const sourceFaces = 2829072
const config = {
  width,
  height,
  samples,
  gl,
  quick,
  film,
  study,
  cost,
  levels,
  gallery,
  materials,
  adaptive,
  order,
  views,
  cpu: cpus()[0]?.model,
}
if (levels) {
  assert.ok(!(gl || quick || film || study || cost))
  const { config: ref } = JSON.parse(await readFile(join(baseline, 'report.json')))
  assert.equal(width, ref.width)
  assert.equal(height, ref.height)
}
assert.ok(
  order.every((m) =>
    [
      'empty',
      'indexed',
      'full',
      'virtual',
      'clusters',
      'root',
      'proxy',
      'balanced',
      'lod',
      'budget',
      'dense',
      'middle',
      'high',
      'pool',
      'bare',
      'sun',
      'clayEmpty',
      'clay',
      'low',
      'multiscale',
      'auto',
    ].includes(m),
  ),
)
await mkdir(out, { recursive: true })

const sum = (rows, key) => rows.reduce((total, row) => total + row[key], 0)
const round = (n) => +n.toFixed(3)
function summary(series) {
  const a = series.filter(Number.isFinite).sort((a, b) => a - b)
  if (!a.length) return null
  const median = (a[Math.floor((a.length - 1) / 2)] + a[Math.floor(a.length / 2)]) / 2
  return { n: a.length, median: round(median), p95: round(a[Math.ceil(a.length * 0.95) - 1]) }
}

// The unmodified surrounding landscape can dominate the whole-frame
// statistic. Also compare only pixels visibly affected by the two scans.
function affected(before, reference, test, fixedMask = false) {
  const [a, b, c] = [before, reference, test].map((buf) => PNG.sync.read(buf).data)
  const histogram = new Uint32Array(256)
  let count = 0,
    total = 0,
    changed = 0
  for (let i = 0; i < a.length; i += 4) {
    let max = 0,
      error = 0
    for (let j = i; j < i + 3; j++) {
      max = Math.max(max, Math.abs(a[j] - b[j]), fixedMask ? 0 : Math.abs(a[j] - c[j]))
      error = Math.max(error, Math.abs(c[j] - b[j]))
    }
    if (max <= 3) continue
    count++
    if (error > 12) changed++
    for (let j = i; j < i + 3; j++) {
      const delta = Math.abs(c[j] - b[j])
      histogram[delta]++
      total += delta
    }
  }
  if (!count) return null
  let n = 0,
    p99 = 0
  for (; p99 < 256; p99++) if ((n += histogram[p99]) >= 0.99 * 3 * count) break
  return { pixels: count, mean: round(total / (3 * count)), p99, over12: changed }
}

async function measure(browser, url, mode, repeat) {
  console.log('Opening', mode, gl ? 'WebGL 2' : 'WebGPU')
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 })
  await page.bringToFront()
  const errors = []
  const requests = { count: 0, partial: 0, bytes: 0 }
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.text().startsWith('[rocks]')) console.log(m.text())
    if (
      m.type() === 'error' ||
      /GPUValidationError|TSL:|Invalid ShaderModule|invalid bind group|shader error/i.test(m.text())
    ) {
      if (errors.length < 4) console.error(m.text().slice(0, 400))
      errors.push(m.text().slice(0, 240))
    }
  })
  page.on('response', (res) => {
    if (!/coast.*\.avg/.test(res.url()) || !res.request().headers().range) return
    requests.count++
    if (res.status() === 206) requests.partial++
    requests.bytes += Number(res.headers()['content-length'] ?? 0)
  })
  if (study || materials) {
    const { prepareStudy } = await import('./matterhorn-rock-media.mjs')
    await prepareStudy(page, mode)
  }
  await page.goto(url + '/examples/studio/tests/bench.html')
  const deadline = setTimeout(() => {
    console.error('Renderer initialization timed out', mode, requests)
    void page.close()
  }, 90000)
  const init = await page
    .evaluate(
      async ({ mode, gl, width, height }) => {
        const { ThreeRenderer } = await import('/src/three/renderer.ts')
        const { Runtime } = await import('/packages/engine/src/index.ts')
        const { generate } = await import('/src/host/worker.ts')
        const { catalog } = await import('/examples/studio/host/catalog.ts')
        const { matterhornPass } = await import('/examples/studio/host/matterhorn-rocks.ts')
        const canvas = document.querySelector('canvas')
        const gpu = await ThreeRenderer.create(canvas, gl, true)
        console.log('[rocks] backend', gpu.device.api, document.visibilityState)
        gpu.resize(width, height)
        const engine = new Runtime(gpu, generate)
        const w = JSON.parse(
          matterhornPass(
            catalog['09-matterhorn.json'],
            ['indexed', 'full'].includes(mode) ? mode : 'virtual',
            mode === 'clusters',
            mode === 'auto' ? 'auto' : mode === 'multiscale',
          ),
        )
        // This comparison needs the fixed high-resolution historical baseline.
        if (mode !== 'auto' && mode !== 'multiscale') w.render.materialStreaming = false
        const vg = w.render.virtualGeometry
        if (['empty', 'bare', 'clayEmpty'].includes(mode)) delete vg.scans
        if (mode === 'bare' || mode === 'sun') w.render.passes.cloudOcclusion = false
        if (mode.startsWith('clay')) w.render.passes.alpineClay = true
        if (mode === 'lod') vg.scans.culling = false
        if (mode === 'dense') Object.assign(vg.scans, { pages: 2048, pixelError: 0.3 })
        if (mode === 'balanced') Object.assign(vg.scans, { pages: 1280, pixelError: 1.4 })
        if (mode === 'middle') Object.assign(vg.scans, { pages: 1344, pixelError: 1 })
        if (mode === 'high') Object.assign(vg.scans, { pages: 1472, pixelError: 0.8 })
        if (mode === 'pool') vg.scans.pages = 2048
        if (mode === 'budget') Object.assign(vg.scans, { pages: 640, pixelError: 2.5 })
        if (mode === 'root') vg.scans.pages = 0
        if (mode === 'proxy') delete vg.scans.fallbackLevel
        const start = performance.now()
        if (!(await engine.load(JSON.stringify(w), { bookmark: 'grain' }))) throw Error('Load cancelled')
        console.log('[rocks] loaded', mode)
        await gpu.submitted()
        const loaded = performance.now()
        async function settle(trace) {
          const start = performance.now()
          for (let i = 0; i < 360; i++) {
            engine.draw()
            await gpu.submitted()
            const stats = gpu.virtualGeometry
            if (trace)
              trace.push({
                ms: performance.now() - start,
                bytes: gpu.memory.texturesSize,
                tiers: stats.scans.map((s) => s.texture.tier),
                targets: stats.scans.map((s) => s.texture.target),
              })
            if (stats?.failed) throw Error('Failed geometry request ' + JSON.stringify(stats))
            if (i > 1 && !stats?.pending && !stats?.missing) return i + 1
            if (gl) await new Promise((resolve) => setTimeout(resolve, 16))
            else await new Promise(requestAnimationFrame)
          }
          throw Error('Not settled ' + JSON.stringify(gpu.virtualGeometry))
        }
        const iterations = await settle()
        window.study = { canvas, gpu, engine, settle }
        return {
          device: gpu.device,
          render: w.render,
          firstMs: loaded - start,
          readyMs: performance.now() - start,
          iterations,
          camera: w.camera,
          bookmarks: w.bookmarks,
          maps: window.loadedMaps,
        }
      },
      { mode, gl, width, height },
    )
    .finally(() => clearTimeout(deadline))
  assert.equal(init.device.api, gl ? 'WebGL 2' : 'WebGPU')
  assert.ok(!init.device.software)
  const noScan = !init.render.virtualGeometry.scans
  if (!noScan) assert.ok(requests.count > 0, 'Missing geometry requests')
  if (materials && mode === 'multiscale') {
    const maps = init.maps.filter(([name]) => name.startsWith('/examples/studio/assets/virtual/'))
    assert.equal(maps.length, 2)
    assert.ok(maps.every(([name, w, h]) => name.endsWith('-base.png') && w === 512 && h === 512))
    assert.equal(init.render.virtualGeometry.scans.multiscale, true)
  }
  if (mode === 'low') {
    assert.equal(
      init.maps.filter(([name]) => name.startsWith('/examples/studio/assets/virtual/coast')).length,
      6,
    )
    assert.ok(
      init.maps.every(([, w, h]) => Math.max(w, h) <= 512),
      JSON.stringify(init.maps),
    )
  }
  assert.equal(requests.count, requests.partial)
  const initialRequests = { ...requests }
  if (film) {
    const { recordRail } = await import('./matterhorn-rock-media.mjs')
    const frames = await recordRail(page, mode, out)
    await page.evaluate(() => window.study.engine.dispose())
    await page.close()
    assert.deepEqual(errors, [])
    return { mode, ...init, initialRequests, requests, frames }
  }
  const shots = {}
  for (const id of [...views, views[0]]) {
    const back = !!shots[id]
    const { image, preview, ...row } = await page.evaluate(
      async ({ id, count, quick, cost, gallery, trace }) => {
        const { canvas, gpu, engine, settle } = window.study
        if (!engine.recall(id)) throw Error('Missing view ' + id)
        const transitions = trace ? [] : undefined
        const iterations = await settle(transitions)
        engine.draw()
        const image = canvas.toDataURL().split(',')[1]
        const preview = gallery ? canvas.toDataURL('image/jpeg', 0.98).split(',')[1] : undefined
        await gpu.submitted()
        const vg = gpu.virtualGeometry
        const records = [],
          queries = [],
          passes = []
        if (count) {
          for (let i = 0; i < (quick ? 2 : 10); i++) {
            engine.draw()
            await gpu.submitted()
          }
          for (let i = 0; i < count; i++) {
            const t = performance.now()
            engine.draw()
            const submit = performance.now() - t
            await gpu.submitted()
            records.push([performance.now() - t, submit])
          }
          if (gpu.timer.supported && !quick) {
            const { passTimings } = await import('/src/three/diagnostics.ts')
            for (let i = 0; i < 10; i++) {
              const t = await gpu.timer.sample(() => engine.draw(), cost)
              queries.push(t)
              if (cost && t !== null) passes.push(passTimings(gpu.timer.window, gpu.timer.labels))
            }
          }
        }
        return {
          image,
          preview,
          iterations,
          transitions,
          scans: vg.scans,
          calls: gpu.stats.calls,
          memory: gpu.memory,
          records,
          queries,
          passes,
        }
      },
      {
        id,
        trace: mode === 'auto',
        count:
          study || (materials && mode === 'low') || back || (noScan && !cost) || mode === 'clusters'
            ? 0
            : samples,
        quick,
        cost,
        gallery,
      },
    )
    const file = join(out, mode + '-' + id + '.png')
    const data = Buffer.from(image, 'base64')
    const triangles = sum(row.scans, 'triangles')
    if (mode === 'full' || mode === 'indexed') assert.equal(triangles, sourceFaces)
    if (mode === 'virtual' && !gl) {
      assert.ok(triangles < sourceFaces)
      assert.ok(sum(row.scans, 'buried') > 0)
    }
    if (!noScan) {
      assert.equal(sum(row.scans, 'faces'), sourceFaces)
      assert.ok(triangles > 0 && triangles <= sourceFaces)
      if (gl) assert.equal(triangles, mode === 'proxy' ? 9552 : 452656)
    }
    if (adaptive && mode === 'auto') {
      const tier = ['grain', 'ledge'].includes(id) ? 'original' : id === 'turn' ? 'multiscale' : 'far'
      assert.deepEqual(
        row.scans.map((s) => s.texture.tier),
        [tier, tier],
      )
      const expected = tier === 'original' ? 'virtual' : 'multiscale'
      const reference = await still(join(out, expected + '-' + id + '.png'))
      row.tierDiff = measureRGB(reference, data)
      assert.ok(row.tierDiff.mean < 0.01 && row.tierDiff.p99 === 0, JSON.stringify(row.tierDiff))
    }
    if (back || repeat) {
      const diff = measureRGB(await still(file), data)
      assert.ok(diff.sigma > 12 && diff.mean < 0.01 && diff.p99 === 0, JSON.stringify(diff))
      if (back) {
        shots[id].returnDiff = diff
        if (row.transitions) shots[id].returnTrace = row.transitions
        continue
      }
      row.repeatDiff = diff
    } else if (gallery) {
      originals.set(file, data)
      previews.set(join(out, mode + '-' + id + '.jpg'), Buffer.from(preview, 'base64'))
    } else await writeFile(file, data)
    shots[id] = { ...row, triangles, requests: { ...requests } }
    console.log(
      mode,
      id,
      triangles,
      ...(mode === 'auto'
        ? [row.scans.map((s) => s.texture?.tier), row.memory.texturesSize / 2 ** 20]
        : []),
      summary(row.records.map((r) => r[0]))?.median,
      'ms',
      summary(row.queries)?.median ?? '',
    )
  }
  const motion =
    (quick && !process.argv.includes('--travel')) ||
    gl ||
    study ||
    cost ||
    levels ||
    (materials && mode === 'low') ||
    ['empty', 'clusters'].includes(mode)
      ? []
      : await page.evaluate(async () => {
          const { engine, gpu } = window.study
          const records = []
          for (let i = 0; i <= 720; i += 6) {
            const frame = engine.frameAt(i)
            const t = performance.now()
            engine.draw(frame)
            const submit = performance.now() - t
            await gpu.submitted()
            const elapsed = performance.now() - t
            const { failed, pending, missing, scans } = gpu.virtualGeometry
            if (failed) throw Error('Geometry failed while moving')
            records.push([
              i,
              elapsed,
              submit,
              pending,
              missing,
              scans.reduce((n, v) => n + v.triangles, 0),
            ])
          }
          return records
        })
  // Separately replay the warm route at wall-clock speed. No image
  // encoding, per-frame GPU fence, or synchronous query in this loop.
  let playback
  if (motion.length && !quick) {
    await page.bringToFront()
    playback = await page.evaluate(async () => {
      const { evaluate } = await import('/packages/engine/src/index.ts')
      const { engine, gpu, settle } = window.study
      engine.recall('grain')
      await settle()
      const frames = []
      const raf = () => new Promise(requestAnimationFrame)
      await raf()
      const start = performance.now()
      let previous = start
      while (true) {
        if (document.visibilityState !== 'visible') throw Error('Playback tab hidden')
        const now = performance.now()
        const elapsed = now - start
        if (elapsed >= 30000) break
        engine.draw(evaluate(engine.world, elapsed / 1000))
        const stats = gpu.virtualGeometry
        if (stats.failed) throw Error('Streaming failed during playback')
        frames.push([
          elapsed,
          now - previous,
          performance.now() - now,
          stats.scans.reduce((n, s) => n + s.missing, 0),
          gpu.memory.texturesSize,
          ...stats.scans.map((s) => (s.texture ? s.texture.tier + '>' + s.texture.target : null)),
        ])
        previous = now
        await raf()
      }
      await gpu.submitted()
      const duration = performance.now() - start
      return { duration, frames }
    })
    console.log(
      mode,
      '30s replay',
      playback.frames.length,
      'frames',
      round((1000 * playback.frames.length) / playback.duration),
      'fps',
    )
  }
  const endScans = await page.evaluate(async () => {
    const { engine, gpu } = window.study
    await gpu.submitted()
    const rows = gpu.virtualGeometry.scans
    engine.dispose()
    return rows
  })
  await page.close()
  assert.deepEqual(errors, [])
  assert.equal(requests.count, requests.partial)
  return { mode, ...init, initialRequests, requests, shots, motion, playback, endScans }
}

const runs = []
await browserTest(
  async (browser, url) => {
    config.browser = browser.version()
    for (const mode of order) {
      const result = await measure(
        browser,
        url,
        mode,
        runs.some((r) => r.mode === mode),
      )
      runs.push(result)
      await writeFile(join(out, 'runs.json'), JSON.stringify({ config, runs }, null, 2))
    }
  },
  [],
  process.cwd(),
  ['--disk-cache-size=2097152', '--disable-gpu-shader-disk-cache'],
)

const report = {}
for (const mode of new Set(film ? [] : order)) {
  const series = runs.filter((r) => r.mode === mode)
  const frames = series.flatMap((r) => r.motion)
  const live = series.filter((r) => r.playback).map((r) => r.playback)
  const result = (report[mode] = {})
  for (const id of views) {
    const rows = series.map((r) => r.shots[id])
    const first = rows[0]
    const records = rows.flatMap((r) => r.records)
    const row = (result[id] = {
      triangles: first.triangles,
      clusters: sum(first.scans, 'clusters'),
      elapsed: summary(records.map((r) => r[0])),
      submit: summary(records.map((r) => r[1])),
      gpu: summary(rows.flatMap((r) => r.queries)),
      allocated: sum(first.scans, 'allocated'),
    })
    if (materials) {
      row.totalMiB = rows.map((s) => round(s.memory.total / 2 ** 20))
      row.texturesMiB = rows.map((s) => round(s.memory.texturesSize / 2 ** 20))
      if (mode === 'auto') {
        const empty = runs.find((r) => r.mode === 'empty').shots[id].memory.texturesSize
        row.tiers = first.scans.map((s) => s.texture.tier)
        row.tierDiff = first.tierDiff
        row.mapsMiB = round((first.memory.texturesSize - empty) / 2 ** 20)
        const expected = { original: 224, multiscale: 24, far: 40 / 3 }[row.tiers[0]]
        for (const shot of rows) {
          assert.ok(Math.abs((shot.memory.texturesSize - empty) / 2 ** 20 - expected) < 0.1)
          assert.ok(shot.transitions.every((t) => t.bytes <= empty + 224 * 2 ** 20))
        }
      }
      if (mode === 'multiscale' || mode === 'low' || mode === 'auto') {
        const ref = runs.find((r) => r.mode === 'virtual')
        assert.deepEqual(series[0].camera, ref.camera)
        assert.deepEqual(series[0].bookmarks, ref.bookmarks)
        for (const shot of rows) {
          assert.equal(shot.triangles, ref.shots[id].triangles)
          assert.equal(shot.calls, ref.shots[id].calls)
          if (mode === 'multiscale')
            assert.ok(shot.memory.texturesSize < ref.shots[id].memory.texturesSize)
        }
        const png = (name) => still(join(out, name + '-' + id + '.png'))
        const [empty, original, variant] = await Promise.all(['empty', 'virtual', mode].map(png))
        row.diff = measureRGB(original, variant)
        row.affected = affected(empty, original, variant, true)
        console.log(mode, id, row.texturesMiB, row.affected)
      }
    }
    if (cost) {
      const spans = rows.flatMap((r) => r.passes.flat())
      row.passes = Object.fromEntries(
        [...new Set(spans.map((p) => p.name))].map((key) => [
          key,
          summary(spans.filter((p) => p.name === key).map((p) => p.ms)),
        ]),
      )
    }
    if ((levels || order.includes('full')) && mode !== 'full' && mode !== 'empty') {
      const png = (k) => still(join(levels && k !== mode ? baseline : out, k + '-' + id + '.png'))
      const [ref, im] = await Promise.all([png('full'), png(mode)])
      if (levels && mode === 'virtual') {
        const check = measureRGB(im, await readFile(join(baseline, mode + '-' + id + '.png')))
        assert.ok(check.mean < 0.01 && check.p99 === 0, JSON.stringify(check))
      }
      row.diff = measureRGB(ref, im)
      if (levels || order.includes('empty')) row.affected = affected(await png('empty'), ref, im)
      console.log(mode, id, 'mean', round(row.diff.mean), 'p99', row.diff.p99, row.affected)
    }
  }
  if (frames.length)
    result.motion = {
      elapsed: summary(frames.map((f) => f[1])),
      submit: summary(frames.map((f) => f[2])),
      pendingFrames: frames.filter((f) => f[3] || f[4]).length,
    }
  if (live.length) {
    const intervals = live.flatMap((r) => r.frames.slice(1).map((f) => f[1]))
    result.playback = {
      fps: round((1000 * live.reduce((n, r) => n + r.frames.length, 0)) / sum(live, 'duration')),
      runs: live.map((r) => round((1000 * r.frames.length) / r.duration)),
      intervals: summary(intervals),
      over50: intervals.filter((t) => t > 50).length,
      missingFrames: live.flatMap((r) => r.frames).filter((f) => f[3] > 0).length,
    }
  }
}
await writeFile(join(out, 'report.json'), JSON.stringify({ config, report }, null, 2))
for (const [file, data] of previews) await writeFile(file, data)
