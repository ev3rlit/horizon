import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { browserTest } from './browser.mjs'
import { compare, measureRGB } from '../../../tests/pixels.mjs'

function checkVelocity(v) {
  assert.ok(v.rockCells === 64 && v.residual < 1e-6)
  assert.ok(Math.abs(v.open[0] - 1) < 0.03 && Math.abs(v.open[1]) < 0.03)
  assert.ok(v.upstream[0] < 0.25 && v.upstream[0] > 0)
  assert.ok(v.top[1] < -0.3 && v.bottom[1] > 0.3)
  assert.ok(Math.hypot(v.dry[0], v.dry[1]) < 0.001)
  assert.ok(v.upstream[2] < 0.01 && v.downstream[2] > 0.75)
  assert.ok(v.back[0][2] > 0.75 && v.back[1][2] < 0.01)
  // A negative transverse component times zero can produce IEEE -0.
  assert.ok(v.across.every((x, i) => x === (i === 0 ? 1 : 0)))
  assert.ok(v.still.every((x, i) => x === (i === 3 ? 1 : 0)))
  assert.ok(v.stopped.max < 0.0001 && v.repeat.max < 0.0001)
  assert.ok(v.period.mean > 0.1 && v.step.mean > 0.005)
  assert.ok(v.smallStep.mean < v.step.mean / 50 && v.smallStep.max < 0.01)
}

// Check the shader against an independent ray/plane intersection in metres.
function checkOptics({ bed, blocked, dry, stone, submerged, ramps, edge, bank }) {
  assert.equal(bank.tested, 257 * 257 * 17 * 2)
  assert.ok(bank.dry > 500000 && bank.deep > 500000)
  assert.equal(bank.dryLeaks, 0)
  assert.equal(bank.wetGaps, 0)
  assert.ok(bank.maxSeam < 0.025, 'diagonal drift ' + bank.maxSeam)
  let previous = 0
  for (const row of bank.rows) {
    assert.ok(row.area > previous && row.soft < row.hard * 0.55 && row.spread >= 2, JSON.stringify(row))
    previous = row.area
  }
  const close = (actual, expected, tolerance) =>
    assert.ok(Math.abs(actual - expected) < tolerance, `${actual} vs ${expected} ±${tolerance}`)
  const n = 1.333,
    theta = Math.PI / 4,
    refracted = Math.asin(Math.sin(theta) / n)
  const z = 2 + Math.tan(refracted)
  const uvY = 0.5 + (3 - z) / ((3 + z) * 2 * Math.tan(Math.PI / 6))
  // A nearest-depth resolve of 4 MSAA samples can differ from the center
  // by a fraction of a pixel. At 257px the footprint spans about 1.4cm.
  close(bed.optics[0], 1, 0.014)
  close(bed.optics[1], 1 / Math.cos(refracted), 0.02)
  close(stone.optics[0], 0.19, 0.014)
  assert.equal(dry.optics[0], 0)
  assert.equal(edge[2], 0)
  assert.equal(bed.optics[2], 1)
  close(bed.light[0], 0.5, 0.001)
  close(bed.light[1], uvY, 1 / 257)
  assert.equal(blocked.optics[2], 0)
  assert.deepEqual(blocked.light.slice(0, 3), [0.5, 0.5, 0.25])
  assert.equal(submerged.optics[2], 1)
  assert.deepEqual(submerged.light.slice(0, 3), [0, 0, 8])
  close(submerged.optics[1], 0.19 / Math.cos(refracted), 0.014)
  // Intersect a straight refracted ray with the sloping plane, then
  // project its endpoint independently of the shader's depth samples.
  assert.equal(ramps.length, 10)
  for (const { height, range, grade, light, optics } of ramps) {
    const angle = Math.atan2(range, height)
    const c = Math.cos(angle),
      s = Math.sin(angle)
    const q = Math.asin(s / n)
    const depth = 1 / (1 - grade * Math.tan(q))
    const dz = depth * Math.tan(q)
    const distance = Math.hypot(range, height) + depth * c + dz * s
    const y = 0.5 + (depth * s - dz * c) / (2 * distance * Math.tan(Math.PI / 6))
    close(light[0], 0.5, 0.001)
    close(light[1], y, 0.5 / 257)
    close(optics[1], depth / Math.cos(q), 0.04)
    assert.ok(optics[2] > 0.99)
  }
  const rs = Math.sin(theta - refracted) / Math.sin(theta + refracted)
  const rp = Math.tan(theta - refracted) / Math.tan(theta + refracted)
  close(bed.optics[3], (rs ** 2 + rp ** 2) / 2, 0.0001)
  close(bed.through[3], ((n - 1) / (n + 1)) ** 2, 0.0001)
  assert.equal(bed.light[3], 1)
  for (const [i, extinction] of [2.25, 1.02, 0.84].entries()) {
    close(bed.through[i], Math.exp(-extinction * bed.optics[1]), 0.001)
    assert.ok(stone.through[i] > bed.through[i] && stone.through[i] < 1)
    assert.equal(dry.through[i], 1)
  }
}

async function probeWorld(page, gl, dir, report) {
  report.device = await page.evaluate(async (gl) => {
    const { ThreeRenderer } = await import('/src/three/renderer.ts')
    const { Runtime } = await import('/packages/engine/src/index.ts')
    const { generate } = await import('/src/host/worker.ts')
    const { catalog } = await import('/examples/studio/host/catalog.ts')
    const canvas = document.querySelector('canvas')
    const renderer = await ThreeRenderer.create(canvas, gl)
    const engine = new Runtime(renderer, generate)
    renderer.resize(960, 400)
    const world = JSON.parse(catalog['08-romsdalen.json'])
    Object.assign(window, { canvas, renderer, engine, world })
    return renderer.device
  }, gl)
  if (process.env.NATIVE_GPU === '1') {
    assert.equal(report.device.api, gl ? 'WebGL 2' : 'WebGPU')
    assert.equal(report.device.software, false)
  }
  async function configure(waterRefraction, reflections = true, bloom = 0.064, rockBRDF = true) {
    await page.evaluate(
      async ({ waterRefraction, reflections, bloom, rockBRDF }) => {
        Object.assign(world.render.passes, { waterRefraction, reflections, rockBRDF })
        world.render.bloom = bloom
        if (!(await engine.load(JSON.stringify(world), true))) throw Error('river stage')
      },
      { waterRefraction, reflections, bloom, rockBRDF },
    )
  }
  async function shot(label, bookmark) {
    const { png, ...meta } = await page.evaluate(async (bookmark) => {
      engine.recall(bookmark)
      engine.draw()
      const png = canvas.toDataURL().split(',')[1]
      const ms = await renderer.timer.sample(() => engine.draw(), true)
      return {
        png,
        ms,
        labels: renderer.timer.labels,
        graph: renderer.frameGraph,
        stats: renderer.stats,
        budget: renderer.targetBudget,
      }
    }, bookmark)
    report[label] = meta
    const data = Buffer.from(png, 'base64')
    await writeFile(dir + '/' + label + '.png', data)
    return data
  }
  const before = {},
    enabled = {}
  const ids = ['stones', 'reach']
  await configure(false, true, 0.064, false)
  const original = await shot('original', 'stones')
  await configure(false)
  for (const id of ids) before[id] = await shot(id + '-off', id)
  report.rockDelta = measureRGB(original, before.stones)
  assert.ok(report.rockDelta.mean > 0.02 && report.rockDelta.mean < 5)
  await configure(true)
  for (const id of ids) {
    const a = report[id + '-off']
    enabled[id] = await shot(id + '-on', id)
    const b = report[id + '-on']
    b.delta = measureRGB(before[id], enabled[id])
    assert.ok(b.delta.mean > 0.05 && b.delta.mean < 5)
    assert.equal(b.stats.calls, a.stats.calls)
    assert.equal(b.stats.triangles, a.stats.triangles)
    assert.equal(b.budget.total - a.budget.total, 960 * 400 * 8)
    assert.deepEqual(b.graph.passes, ['visibility', 'scene-hdr', 'river-refraction', 'bloom-resolve'])
    if (b.labels) {
      for (const key of ['river-refraction', 'reflection', 'landscape'])
        assert.equal(b.labels.filter((label) => label === key).length, 1, key)
    }
  }
  const edit = (extinction) =>
    page.evaluate((extinction) => {
      const edited = structuredClone(world)
      if (extinction) edited.water.extinction = extinction
      return engine.update(JSON.stringify(edited))
    }, extinction)
  assert.ok(await edit([0, 0, 0]))
  report.extinctionDelta = measureRGB(enabled.stones, await shot('clear', 'stones'))
  assert.ok(report.extinctionDelta.mean > 0.1)
  assert.ok(await edit(null))
  report.liveRestore = compare(enabled.stones, await shot('reset', 'stones'))
  for (const key of ['textures', 'geometries', 'calls', 'triangles']) {
    assert.equal(report.clear.stats[key], report['stones-on'].stats[key])
    assert.equal(report.reset.stats[key], report['stones-on'].stats[key])
  }
  const detail = (value) =>
    page.evaluate((value) => {
      const edited = structuredClone(world)
      if (value !== null) edited.render.rockPixelError = value
      return engine.update(JSON.stringify(edited))
    }, value)
  assert.ok(await detail(0.45))
  const fine = await shot('fine', 'stones')
  assert.ok(await detail(6))
  const coarse = await shot('coarse', 'stones')
  assert.ok(report.coarse.stats.triangles < report.fine.stats.triangles)
  report.rockLodDelta = measureRGB(fine, coarse)
  assert.ok(report.rockLodDelta.mean > 0.1)
  assert.ok(await detail(null))
  report.rockLodRestore = compare(enabled.stones, await shot('redistributed', 'stones'))
  assert.equal(report.redistributed.stats.triangles, report['stones-on'].stats.triangles)
  await configure(true, false, 0)
  const plain = await shot('plain', 'stones')
  assert.deepEqual(report.plain.graph.passes, ['visibility', 'scene-hdr', 'river-refraction', 'resolve'])
  assert.ok(!report.plain.labels?.includes('reflection'))
  assert.ok(measureRGB(plain, enabled.stones).mean > 0.05)
  await configure(false)
  report.disabledDelta = compare(before.stones, await shot('disabled', 'stones'))
  await configure(true)
  report.restoredDelta = compare(enabled.stones, await shot('restored', 'stones'))
  for (const key of ['textures', 'geometries'])
    assert.equal(report.restored.stats[key], report['stones-on'].stats[key])
  await page.evaluate(async () => {
    delete world.water.shoreDepth
    if (!(await engine.load(JSON.stringify(world), true))) throw Error('no shore')
  })
  await shot('no-shore', 'stones')
  assert.equal(report['no-shore'].budget.river, 0)
  assert.ok(!report['no-shore'].graph.passes.includes('river-refraction'))
  await page.evaluate(() => engine.dispose())
}

const out = process.env.OUT ?? 'artifacts/river'
await browserTest(async (browser, url) => {
  for (const gl of [false, true]) {
    const dir = out + (gl ? '/webgl' : '/webgpu')
    await mkdir(dir, { recursive: true })
    const page = await browser.newPage()
    const report = { errors: [], fixtures: [] }
    page.on('pageerror', (e) => report.errors.push(e.message))
    page.on('console', (m) => {
      if (m.type() === 'error' || /GPUValidationError|GL_INVALID|shader error/i.test(m.text()))
        report.errors.push(m.text().slice(0, 1500))
    })
    try {
      await page.goto(url + '/examples/studio/tests/bench.html')
      for (const reversed of [false, true]) {
        const probe = await page.evaluate(
          async ([gl, reversed]) => {
            const { probeWater } = await import('/examples/studio/tests/river-probe.mjs')
            return probeWater(gl, reversed)
          },
          [gl, reversed],
        )
        report.fixtures.push(probe)
        checkOptics(probe)
        if (!reversed) checkVelocity(probe.velocity)
      }
      await probeWorld(page, gl, dir, report)
      assert.deepEqual(report.errors, [])
      console.log(
        report.device.api,
        'refraction, foreground, attenuation, Fresnel, restore',
        report.restoredDelta,
      )
    } finally {
      await writeFile(dir + '/report.json', JSON.stringify(report, null, 2))
      await page.close()
    }
  }
})
