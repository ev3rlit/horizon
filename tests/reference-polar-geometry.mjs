import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { PNG } from 'pngjs'
import { pinhole } from '../src/reference/camera.ts'
import { stationIndex } from '../examples/studio/polar-relay/reference/index.ts'
import { faceLabels } from '../examples/studio/polar-relay/reference/primary.ts'
import { polarRelay } from '../examples/studio/polar-relay/reference/station.ts'
import { snapshot } from '../scripts/reference/polar/render.ts'

const digest = (data) => createHash('sha256').update(data).digest('hex')

// Measure the raw difference first. Check the exact CPU surface IDs on
// either side of the sample to distinguish raster coverage from missing parts.
function compare(image, groups, materials, station) {
  const { width, height, data } = image
  const cast = pinhole(station.scene.data.camera, width, height)
  const index = stationIndex(station)
  const { labels } = faceLabels(station)
  function nearby(x, y, group, material) {
    for (const r of [1 / 512, 1 / 256, 1 / 128, 1 / 64, 0.125, 0.25, 0.5]) {
      for (const u of [-r, 0, r])
        for (const v of [-r, 0, r]) {
          if (!u && !v) continue
          const face = index.closest(cast(x + u, y + v))?.face
          if (face ? labels[face.id] === group && face.material + 1 === material : !group && !material)
            return r
        }
    }
    return null
  }
  let groupErrors = 0,
    materialErrors = 0,
    mismatches = 0,
    outsideNeighbourhood = 0,
    unresolved = 0
  const subpixel = {}
  assert.equal(groups.length, width * height * 2)
  assert.equal(materials.length, width * height)
  const examples = []
  for (let i = 0; i < width * height; i++) {
    const group = data[i * 4] | (data[i * 4 + 1] << 8)
    const material = data[i * 4 + 2]
    const groupError = group !== groups.readUInt16LE(2 * i),
      materialError = material !== materials[i]
    if (!groupError && !materialError) continue
    if (groupError) groupErrors++
    if (materialError) materialErrors++
    mismatches++
    const x = i % width,
      y = Math.floor(i / width)
    let edge = false
    for (let r = Math.max(0, y - 1); r <= Math.min(height - 1, y + 1); r++)
      for (let c = Math.max(0, x - 1); c <= Math.min(width - 1, x + 1); c++) {
        const k = r * width + c
        if (groups.readUInt16LE(k * 2) === group && materials[k] === material) edge = true
      }
    const r = nearby(x, y, group, material)
    if (r) subpixel[r] = (subpixel[r] ?? 0) + 1
    if (!edge) outsideNeighbourhood++
    if (!r && !edge) unresolved++
    if (!edge && examples.length < 5)
      examples.push({
        x,
        y,
        gpu: [group, material],
        cpu: [groups.readUInt16LE(i * 2), materials[i]],
        offsetPx: r,
      })
  }
  return {
    pixels: width * height,
    groupErrors,
    materialErrors,
    mismatches,
    outsideNeighbourhood,
    subpixel,
    unresolved,
    examples,
  }
}

// Read actual ID pixels before and after culling. Include changes in eye,
// clipping planes and zoom as well as the four named cameras.
async function cameraSweep(page, url) {
  await page.goto(url)
  return page.evaluate(async () => {
    const canvas = document.getElementById('view')
    const gl = canvas.getContext('webgl2')
    const pixels = new Uint8Array(canvas.width * canvas.height * 4)
    const results = []
    let calls = 0,
      triangles = 0
    for (const view of ['main', 'stairs', 'plant', 'relay']) {
      for (const move of ['', 'ArrowUp', 'ArrowLeft', '+', 'ArrowDown', '-', 'ArrowRight']) {
        if (move) {
          canvas.dispatchEvent(new KeyboardEvent('keydown', { key: move }))
          await new Promise((resolve) => requestAnimationFrame(resolve))
        } else if (view !== 'main') document.querySelector('[data-view=' + view + ']').click()
        gl.readPixels(0, 0, canvas.width, canvas.height, gl.RGBA, gl.UNSIGNED_BYTE, pixels)
        if (gl.getError() || !pixels.some((byte, i) => i % 4 === 0 && byte))
          throw new Error('Empty or invalid ID readback')
        const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', pixels)), (v) =>
          v.toString(16).padStart(2, '0'),
        ).join('')
        const s = window.inspection
        results.push({ view, move, calls: s.calls - calls, triangles: s.triangles - triangles, hash })
        calls = s.calls
        triangles = s.triangles
      }
    }
    return { frames: results, uploads: window.inspection }
  })
}

export async function checkGeometry(browser, root) {
  const read = (name) => readFile(join(root, name))
  const layout = JSON.parse(await read('geometry.json'))
  const render = JSON.parse(await read('render.json'))
  const groups = await read('groups.u16le'),
    materials = await read('materials.u8')
  assert.equal(layout.html, digest(await read('geometry.html')))
  assert.equal(render.scene, layout.scene)
  const station = polarRelay()
  const current = snapshot(station)
  assert.equal(current.scene, render.scene)
  assert.equal(current.geometry, render.geometry)
  assert.equal(render.files['groups.u16le'], digest(groups))
  assert.equal(render.files['materials.u8'], digest(materials))
  const page = await browser.newPage({ offline: true, viewport: { width: 1440, height: 1100 } })
  const issues = []
  page.on('pageerror', (error) => issues.push(error.message))
  page.on('request', (req) => {
    if (!req.url().startsWith('file:')) issues.push(req.url())
  })
  // Count real GL submissions and uploads, independently of the page's own counters.
  await page.addInitScript(() => {
    const gl = WebGL2RenderingContext.prototype
    const check = (window.inspection = {
      calls: 0,
      buffers: 0,
      textures: 0,
      triangles: 0,
      coating: 0,
      coatingUploads: 0,
    })
    const draw = gl.drawElementsInstanced,
      upload = gl.bufferData,
      image = gl.texImage2D,
      mipmap = gl.generateMipmap
    for (const name of ['bufferSubData', 'texSubImage2D']) {
      const original = gl[name]
      gl[name] = function (...args) {
        check.updates = (check.updates ?? 0) + 1
        return original.apply(this, args)
      }
    }
    gl.drawElementsInstanced = function (mode, count, type, offset, instances) {
      check.calls++
      check.triangles += (count * instances) / 3
      return draw.call(this, mode, count, type, offset, instances)
    }
    gl.bufferData = function (...args) {
      check.buffers += args[1].byteLength
      return upload.apply(this, args)
    }
    gl.texImage2D = function (...args) {
      if (args[2] === this.RGB565) {
        check.coatingUploads++
        check.coating += args[8].byteLength
        check.coatingSize = [args[3], args[4]]
      } else check.textures += args[8].byteLength
      return image.apply(this, args)
    }
    gl.generateMipmap = function (target) {
      check.maxLevel = this.getTexParameter(target, this.TEXTURE_MAX_LEVEL)
      return mipmap.call(this, target)
    }
  })
  const url = pathToFileURL(join(root, 'geometry.html')).href
  await page.goto(url + '?ids')
  assert.deepEqual(issues, [])
  const metrics = await page.evaluate(() => {
    const canvas = document.getElementById('view')
    const gl = canvas.getContext('webgl2')
    const info = gl.getExtension('WEBGL_debug_renderer_info')
    return {
      ...window.inspection,
      renderer: gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER),
      depthBits: gl.getParameter(gl.DEPTH_BITS),
      url: canvas.toDataURL(),
    }
  })
  const { url: src, ...measured } = metrics
  const ids = PNG.sync.read(Buffer.from(src.split(',')[1], 'base64'))
  assert.deepEqual([ids.width, ids.height], [1620, 929])
  const agreement = compare(ids, groups, materials, station)
  const stats = {
    scene: layout.scene,
    html: layout.html,
    browser: browser.version(),
    idHash: digest(ids.data),
    ...measured,
    bytes: measured.buffers + measured.textures,
    totalUploadBytes: measured.buffers + measured.textures + measured.coating,
    matrixBytes: layout.matrixBytes,
    ...agreement,
  }
  console.log('WebGL 2 ID readback', stats)
  assert.equal(measured.calls, 8)
  assert.ok(measured.triangles > 0 && measured.triangles <= layout.triangles)
  assert.equal(measured.buffers, layout.buffers)
  assert.equal(measured.textures, layout.vectors.bytes)
  assert.equal(stats.bytes, layout.bytes)
  assert.ok(stats.bytes <= 120 * 1024)
  assert.deepEqual(measured.coatingSize, [256, 256])
  assert.equal(measured.maxLevel, 2)
  assert.equal(measured.coatingUploads, 1)
  assert.equal(measured.coating, layout.coating.uploadBytes)
  assert.equal(layout.coating.bytes, measured.coating * (1 + 1 / 4 + 1 / 16))
  assert.ok(stats.bytes < 0.62 * layout.matrixBytes)
  assert.ok(agreement.mismatches / agreement.pixels <= 0.001)
  assert.ok(agreement.unresolved / agreement.pixels <= 0.00001)
  const baseline = await cameraSweep(page, url + '?ids&all')
  const sweep = await cameraSweep(page, url + '?ids')
  for (const { uploads } of [baseline, sweep]) {
    assert.equal(uploads.buffers, measured.buffers)
    assert.equal(uploads.textures, measured.textures)
    assert.equal(uploads.coatingUploads, 1)
    assert.equal(uploads.coating, measured.coating)
    assert.equal(uploads.updates ?? 0, 0)
  }
  assert.equal(sweep.frames.length, 28)
  assert.equal(baseline.frames.length, sweep.frames.length)
  for (const [i, frame] of sweep.frames.entries()) {
    const ref = baseline.frames[i]
    assert.equal(ref.calls, layout.batches.length)
    assert.equal(ref.triangles, layout.triangles)
    assert.ok(frame.calls > 0 && frame.calls <= ref.calls)
    assert.ok(frame.triangles > 0 && frame.triangles <= ref.triangles)
    assert.equal(frame.hash, ref.hash, 'Lost visible samples at ' + frame.view + '/' + frame.move)
  }
  for (const limit of [
    ['stairs', 0.58],
    ['plant', 0.45],
    ['relay', 0.18],
  ]) {
    const poses = sweep.frames.filter((frame) => frame.view === limit[0])
    assert.ok(new Set(poses.map((p) => p.hash)).size >= 5)
    assert.ok(poses[0].triangles < layout.triangles * limit[1], limit[0] + ' culling budget')
  }
  const culling = {
    comparisons: sweep.frames.length,
    uncroppedPixelsPerFrame: ids.width * ids.height,
    trianglesBefore: layout.triangles,
    frames: sweep.frames,
    identical: true,
    reuploads: 0,
  }
  console.log(
    'Verified frustum culling',
    sweep.frames.filter((f) => !f.move).map((f) => [f.view, f.calls, f.triangles]),
  )
  await page.goto(url)
  const canvas = page.locator('#view')
  assert.equal(await page.locator('#rows tr').count(), 8)
  const shot = async () => digest(await canvas.screenshot())
  const first = await shot()
  for (const width of [1440, 375, 320]) {
    await page.setViewportSize({ width, height: width > 500 ? 1100 : 860 })
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    await page.screenshot({ path: join(root, 'geometry-' + width + '.png'), fullPage: true })
  }
  await page.setViewportSize({ width: 1440, height: 1100 })
  await canvas.press('ArrowLeft')
  await page.waitForFunction(() => window.inspection.calls >= 16)
  assert.notEqual(await shot(), first)
  await canvas.press('Home')
  assert.equal(await shot(), first)
  const shots = new Set([first])
  let plant
  for (const name of ['stairs', 'plant', 'relay']) {
    await page.locator('[data-view="' + name + '"]').click()
    const data = await canvas.screenshot({ path: join(root, 'view-' + name + '.png') })
    shots.add(digest(data))
    if (name === 'plant') plant = digest(data)
  }
  await page.locator('#home').click()
  assert.equal(await shot(), first)
  for (const mode of [0, 1, 2]) {
    await page.locator('[data-mode="' + mode + '"]').click()
    shots.add(await shot())
  }
  assert.equal(shots.size, 7)
  await page.locator('[data-mode="4"]').click()
  assert.equal(await shot(), first)
  const last = await page.evaluate(() => window.inspection)
  assert.equal(last.buffers, measured.buffers)
  assert.equal(last.textures, measured.textures)
  assert.equal(last.coatingUploads, 1)
  assert.equal(last.coating, measured.coating)
  assert.equal(last.updates ?? 0, 0)
  assert.ok(last.calls <= 11 * measured.calls)
  assert.ok(last.triangles < 11 * layout.triangles)
  await page.goto(url + '?start#plant')
  assert.equal(await shot(), plant)
  assert.deepEqual(issues, [])
  await writeFile(
    join(root, 'geometry-check.json'),
    JSON.stringify({ ...stats, culling }, null, 2) + '\n',
  )
  await page.close()
}
