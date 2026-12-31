import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { PNG } from 'pngjs'
import { onDevice } from './browser.mjs'
import { bundle, output } from './build.mjs'
import { difference } from './exercise.mjs'
import { ray } from './probe.ts'

// A still picture can hide screen-space grain. Rotate the lens about one
// fixed eye, reproject its rays, then compare only the grass contribution.
function project(p, [x, y, s], w, h) {
  const right = Math.cos(p.yaw) * x - Math.sin(p.yaw) * s
  const front = Math.sin(p.yaw) * x + Math.cos(p.yaw) * s
  const up = Math.cos(p.pitch) * y - Math.sin(p.pitch) * front
  const z = Math.cos(p.pitch) * front + Math.sin(p.pitch) * y
  const k = (0.5 * h) / (z * Math.tan(0.5 * p.fov))
  return [w * 0.5 + k * right - 0.5, h * 0.5 - k * up - 0.5]
}
function contribution(off, on) {
  const a = PNG.sync.read(off),
    b = PNG.sync.read(on)
  const { width: w, height: h } = a
  const signed = new Float32Array(w * h)
  for (let i = 0; i < signed.length; i++) {
    const k = 4 * i
    signed[i] =
      0.25 * (b.data[k] - a.data[k]) +
      0.6 * (b.data[k + 1] - a.data[k + 1]) +
      0.15 * (b.data[k + 2] - a.data[k + 2])
  }
  function at(x, y) {
    const i = Math.floor(x),
      j = Math.floor(y),
      s = i + j * w,
      t = s + w
    const u = x - i,
      v = y - j
    return (
      (1 - v) * (signed[s] * (1 - u) + signed[s + 1] * u) + v * (signed[t] * (1 - u) + signed[t + 1] * u)
    )
  }
  // Reject a uniform tint. Measure a signed local difference to remove
  // low-frequency changes to sun and shadow.
  const edge = (x, y) => at(x, y) - 0.5 * (at(x - 3, y) + at(x + 3, y))
  return { w, h, at, edge }
}
function windowAt(pose, target, { w, h }) {
  const offset = [target.x - pose.x, target.y - pose.y, target.s - pose.s]
  const d = Math.hypot(...offset)
  const [x, y] = project(pose, offset, w, h)
  const r = Math.round(Math.min(0.147 * h, (((0.5 * h) / Math.tan(0.5 * pose.fov)) * 55) / d))
  const roi = [Math.round(x) - r, Math.round(y) - r, 2 * r, 2 * r]
  assert.ok(x - r > 4 && x + r < w - 5 && y - r > 4 && y + r < h - 5)
  return { d, roi }
}
function sample(image, roi) {
  const [u, v, w, h] = roi
  let edges = 0,
    affected = 0
  for (let j = v; j < v + h; j++)
    for (let i = u; i < u + w; i++) {
      if (Math.abs(image.at(i, j)) > 8) affected++
      edges += Math.abs(image.edge(i, j))
    }
  return { area: w * h, affected, meanEdge: edges / (w * h) }
}
function correlation(sums) {
  const [aa, bb, cc, ab, ac] = sums
  return { world: ab / Math.sqrt(aa * bb), screen: ac / Math.sqrt(aa * cc) }
}
function compare(sums, a, b, c) {
  sums[0] += a * a
  sums[1] += b * b
  sums[2] += c * c
  sums[3] += a * b
  sums[4] += a * c
}
function parallax(terrain, pose, image, near, moved) {
  const sums = [0, 0, 0, 0, 0]
  const pixel = (p, x, y, s) => project(p, [x - p.x, y - p.y, s - p.s], image.w, image.h)
  let samples = 0
  for (const [x, y, s] of terrain) {
    const [u, v] = pixel(pose, x, y, s),
      [i, j] = pixel(near, x, y, s)
    if (Math.min(u, v, i, j) < 5 || Math.max(i, u) >= image.w - 5 || Math.max(j, v) >= image.h - 5)
      continue
    compare(sums, image.edge(u, v), moved.edge(i, j), moved.edge(u, v))
    samples++
  }
  return { ...correlation(sums), samples }
}
function alignment(pose, image, rotated, moved, roi) {
  const [u, v, w, h] = roi
  const sums = [0, 0, 0, 0, 0]
  for (let j = v; j < v + h; j++)
    for (let i = u; i < u + w; i++) {
      const { direction } = ray(pose, (i + 0.5) / image.w, (j + 0.5) / image.h)
      const [x, y] = project(rotated, direction, image.w, image.h)
      const a = image.edge(i, j),
        b = moved.edge(x, y),
        c = moved.edge(i, j)
      compare(sums, a, b, c)
    }
  return correlation(sums)
}

// Test an already distributed offline file without replacing it with a fresh bundle.
const built = process.argv[2] === '--built'
const selected = process.argv[built ? 3 : 2]
if (selected && !['webgpu', 'webgl2'].includes(selected)) throw Error('Expected webgpu or webgl2')
const destination = join(output, selected ? 'survey-' + selected : 'distance')
await onDevice(async (browser) => {
  await mkdir(destination, { recursive: true })
  const file = built ? pathToFileURL(join(output, 'index.html')).href : await bundle()
  const hash = createHash('sha256')
    .update(await readFile(fileURLToPath(file)))
    .digest('hex')
  const results = []
  for (const api of selected ? [selected] : ['webgpu', 'webgl2'])
    for (const height of selected ? [1080] : [1080, 2160]) {
      const errors = []
      const width = (height * 16) / 9
      const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 })
      page.on('pageerror', (error) => errors.push(String(error)))
      page.on('console', (m) => {
        if (m.type() === 'error') errors.push(m.text().slice(0, 500))
      })
      await page.goto(file + '?inspect=1&seed=703&view=8&api=' + api + '&h=' + height)
      await page.waitForFunction(() => window.copperbend?.state || document.body.dataset.error)
      const cameras = await page.evaluate(() => {
        if (document.body.dataset.error) throw Error(document.body.dataset.error)
        const { guided } = window.copperbend
        return [0, 5, 7, 8, 9, 11, 15].map((time) => guided(8, time))
      })
      const top = cameras[0],
        target = cameras.at(-1)
      const terrain = await page.evaluate((target) => {
        const { level } = window.copperbend
        const points = []
        for (let i = -52; i <= 52; i++)
          for (let j = -52; j <= 52; j++) {
            const x = target.x + i,
              s = target.s + j
            points.push([x, level.land.height(x, s), s])
          }
        return points
      }, target)
      async function pair(name, pose, all = false) {
        const images = [],
          states = []
        for (const active of [false, true]) {
          const state = await page.evaluate(
            async ({ pose, active, all }) => {
              const { level } = window.copperbend
              const { counts, report, trees } = await level.draw(pose, 0.25, 1, 0, true, {
                grass: active || !all,
                farGrass: active,
                detail: true,
                surface: true,
              })
              await level.device.idle()
              await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
              return { trees, counts, size: report.renderSize }
            },
            { pose, active, all },
          )
          assert.deepEqual(state.size, [width, height])
          const bytes = await page.screenshot({ type: 'png' })
          await writeFile(
            join(destination, [api, height, name, active ? 'on' : 'off'].join('-') + '.png'),
            bytes,
          )
          states.push(state)
          images.push(bytes)
        }
        const [a, b] = states
        assert.equal(a.trees, b.trees)
        assert.equal(a.counts.plumes, 0)
        for (const key of ['crowns', 'moments', 'boughs', 'twigs', 'buds', 'casters'])
          assert.equal(a.counts[key], b.counts[key], key)
        if (!all)
          for (const key of ['blades', 'flowers', 'tufts', 'drifts'])
            assert.equal(a.counts[key], b.counts[key], key)
        const diff = difference(...images)
        const image = contribution(...images)
        const result = { api, height, name, pose, surface: true, onlyFar: !all, ...b, diff }
        if (!all) {
          const { d, roi } = windowAt(pose, target, image)
          Object.assign(result, {
            d,
            metresPerPixel: (d * (2 * Math.tan(0.5 * pose.fov))) / height,
            roi,
            ...sample(image, roi),
          })
        }
        results.push(result)
        console.log(api, height, name, diff.strong, result.affected, result.meanEdge)
        return { result, image }
      }
      // The aperture and target are fixed. The outer pair is beyond the
      // representative-point support at the respective native resolution.
      const scale = (height === 1080 ? 2120 : 3700) / 974
      const beyond = { ...top }
      for (const key of ['x', 'y', 's']) beyond[key] = target[key] + (top[key] - target[key]) * scale
      await pair('outer', beyond)
      for (const [i, name] of [
        'overlook',
        'river',
        'hillside',
        'approach',
        'clearing',
        'flowers',
        'walk',
      ].entries()) {
        const pose = cameras[i]
        const { result, image } = await pair(name, pose, i >= 5)
        if (i === 0 || i === 1) {
          const rotated = { ...pose, yaw: pose.yaw + 0.027 }
          const moved = await pair(name + '-pan', rotated)
          result.alignment = alignment(pose, image, rotated, moved.image, result.roi)
          const nearer = await page.evaluate((t) => window.copperbend.guided(8, t), i === 0 ? 1 : 5.29)
          const approach = await pair(name + '-move', nearer)
          result.parallax = parallax(terrain, pose, image, nearer, approach.image)
          console.log('edge registration', result.alignment, result.parallax)
        }
      }
      assert.deepEqual(errors, [])
      await page.close()
      await writeFile(
        join(destination, 'evidence.json'),
        JSON.stringify({ hash, browser: browser.version(), results }, null, 2),
      )
    }
  for (const r of results) {
    assert.ok(r.diff.strong > 1000, r.name + ' must visibly change')
    if (!r.onlyFar) continue
    if (r.name === 'outer') assert.ok(r.metresPerPixel > 1.12)
    if (r.name === 'overlook' || r.name === 'outer') {
      for (const key of ['blades', 'flowers', 'tufts', 'drifts']) assert.equal(r.counts[key], 0)
    }
    assert.ok(r.affected > r.area * 0.015, r.name + ' loses the meadow')
    assert.ok(r.meanEdge > 0.55, r.name + ' only changes the base tint')
    if (r.alignment) {
      assert.ok(r.parallax.samples > 10000)
      assert.ok(
        r.parallax.world > 0.25 && r.parallax.world > r.parallax.screen + 0.2,
        r.name + ' loses the patch during the descent',
      )
      assert.ok(r.alignment.world > 0.55, r.name + ' drops the terrain pattern')
      assert.ok(r.alignment.world > r.alignment.screen + 0.4, r.name + ' sticks to the lens')
    }
  }
})
