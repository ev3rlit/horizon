// Convert the CC0 source UV islands into repeatable material coordinates
// for bent leaves. This offline step uses a browser as a local image codec.
// No site, runtime frame, photograph of the landscape or camera is involved.
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve, basename } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createHash } from 'node:crypto'
import { chromium } from 'playwright'
import assert from 'node:assert/strict'

const originals = [
  {
    url: 'https://dl.polyhaven.org/file/ph-assets/Models/jpg/2k/island_tree_02/island_tree_02_leaves_diff_2k.jpg',
    sha256: 'e5c56ca13525aed76572852da5f69ae87cbee9e15abe2e1eff23adf92975f14a',
  },
  {
    url: 'https://dl.polyhaven.org/file/ph-assets/Models/png/2k/island_tree_02/island_tree_02_leaves_alpha_2k.png',
    sha256: '30c36ae0d9023400035f0af9d336ed5f73a84bf8a88c8e2bec8faa07d725992b',
  },
  {
    url: 'https://dl.polyhaven.org/file/ph-assets/Models/jpg/2k/island_tree_02/island_tree_02_leaves_nor_gl_2k.jpg',
    sha256: 'efa74b8b59a7466a295bf210505560002990183817b6c33663f3ec0dd438dd73',
  },
  {
    url: 'https://dl.polyhaven.org/file/ph-assets/Models/jpg/4k/grass_medium_02/grass_medium_02_diff_4k.jpg',
    sha256: 'a74f479fbd87b0b41fe040e2806d3c3118e1680c89f409e6d0bce42979206bf3',
  },
  {
    url: 'https://dl.polyhaven.org/file/ph-assets/Models/png/4k/grass_medium_02/grass_medium_02_alpha_4k.png',
    sha256: 'f218f51125b15064ea0bd6064c9aa3439bad127368eca1aeae7f605c89fb8ac8',
  },
  {
    url: 'https://dl.polyhaven.org/file/ph-assets/Models/jpg/4k/grass_medium_02/grass_medium_02_dry_diff_4k.jpg',
    sha256: '1570c305cd7411436f091371ba72777e1c75414069739f73fe9af32e255ac3b2',
  },
  {
    url: 'https://dl.polyhaven.org/file/ph-assets/Models/jpg/4k/grass_medium_02/grass_medium_02_nor_gl_4k.jpg',
    sha256: '75a208bf4187e326702f8905d01bf27ac823988a5b6ff334244afa1d1dc3b2a0',
  },
]

if (process.argv[2] === '--sources') {
  for (const { url } of originals) console.log(url)
  process.exit(0)
}
const input = process.argv[2]
if (!input) throw new Error('Pass the local directory of original maps. Use --sources for URLs.')
const output = resolve(process.argv[3] ?? fileURLToPath(new URL('.', import.meta.url)))
const paths = originals.map(({ url, sha256 }) => {
  const file = resolve(input, basename(url))
  assert.equal(createHash('sha256').update(readFileSync(file)).digest('hex'), sha256, basename(url))
  return file
})
function sampleMaterials() {
  async function pixels(id) {
    const response = await fetch('/files/' + id)
    const image = await createImageBitmap(await response.blob(), { colorSpaceConversion: 'none' })
    const c = new OffscreenCanvas(image.width, image.height)
    const ctx = c.getContext('2d')
    ctx.drawImage(image, 0, 0)
    image.close()
    return ctx.getImageData(0, 0, c.width, c.height)
  }
  // The source atlases have different pixel pitches. Coordinates in
  // these tiny layout tables are in 1/480 of the relevant atlas width.
  // Base (petiole), tip, enclosing width, left/right isolation bounds.
  const trees = [
    [45, 191, 43, 10, 80, 3, 74],
    [132, 186, 132, 10, 110, 74, 168],
    [198, 173, 192, 16, 88, 168, 239],
    [286, 172, 278, 23, 86, 239, 321],
    [361, 198, 337, 10, 90, 321, 406],
    [45, 467, 40, 302, 103, 2, 92],
    [151, 479, 134, 278, 93, 92, 185],
    [236, 475, 242, 290, 96, 185, 290],
  ]
  // Direction varies between the source islands. Trace the widest blade
  // crossing each scan line inside its own corridor. Preserve its midrib,
  // desiccation and damage but let the simulated ribbon determine width.
  const blades = [
    [4, 57, 454, 65],
    [66, 113, 388, 99],
    [168, 201, 345, 135],
    [312, 357, 426, 129],
    [429, 470, 468, 72],
    [377, 417, 295, 129],
    [439, 474, 370, 142, true],
    [307, 367, 424, 159, true],
  ]
  function rgba(map, x, y) {
    const i =
      4 *
      (Math.min(map.height - 1, Math.max(0, y)) * map.width + Math.min(map.width - 1, Math.max(0, x)))
    return i
  }
  function copy(tex, i, source, x, y, alpha) {
    const u = Math.floor(x),
      v = Math.floor(y),
      fx = x - u,
      fy = y - v
    const a = rgba(source, u, v),
      b = rgba(source, u + 1, v),
      c = rgba(source, u, v + 1),
      d = rgba(source, u + 1, v + 1)
    const p = source.data
    for (let k = 0; k < 3; k++)
      tex[i + k] =
        ((1 - fx) * p[a + k] + fx * p[b + k]) * (1 - fy) + ((1 - fx) * p[c + k] + fx * p[d + k]) * fy
    tex[i + 3] = alpha
  }
  return (async () => {
    const atlas = new OffscreenCanvas(2048, 2048)
    const ctx = atlas.getContext('2d')
    const albedo = ctx.createImageData(2048, 2048)
    const normals = ctx.createImageData(2048, 2048)
    const [rgb, opacity, relief] = await Promise.all([0, 1, 2].map(pixels))
    const k = rgb.width / 480
    const coverage = []
    for (const [index, [x0, y0, x1, y1, span, min, max]] of trees.entries()) {
      let covered = 0
      for (let row = 0; row < 1024; row++) {
        const t = (row + 0.5) / 1024
        const y = (y0 + (y1 - y0) * t) * k
        for (let col = 0; col < 256; col++) {
          const x = x0 + (x1 - x0) * t + ((col + 0.5) / 256 - 0.5) * span
          const i = 4 * ((row + (index >> 2) * 1024) * 2048 + 1024 + (index % 4) * 256 + col)
          const a =
            x >= min && x < max ? opacity.data[rgba(opacity, Math.round(x * k), Math.round(y))] : 0
          if (a > 127) covered++
          copy(albedo.data, i, rgb, x * k, y, a)
          copy(normals.data, i, relief, x * k, y, 255)
        }
      }
      if (covered < 70000 || covered > 235000)
        throw Error('Broken leaf selection ' + index + ' at ' + covered)
      coverage.push(covered)
    }
    const [green, mask, dry, grooves] = await Promise.all([3, 4, 5, 6].map(pixels))
    const r = green.width / 480
    for (const [index, [left, right, base, tip, straw]] of blades.entries()) {
      const source = straw ? dry : green
      let last,
        miss = 0
      for (let row = 0; row < 2048; row++) {
        const y = (base + ((tip - base) * (row + 0.5)) / 2048) * r
        let width = 0,
          first = -1,
          start = -1
        for (let col = Math.round(left * r); col <= Math.round(right * r); col++) {
          const hot = col < Math.round(right * r) && mask.data[rgba(mask, col, Math.round(y))] > 175
          if (hot && start === -1) start = col
          if (!hot && start !== -1) {
            if (col - start > width) {
              first = start
              width = col - start
            }
            start = -1
          }
        }
        if (width > 3) last = [first, width]
        else {
          miss++
          if (!last) throw Error('Root lies outside blade ' + index)
        }
        const [x0, w] = last
        for (let col = 0; col < 128; col++) {
          const u = (col + 0.5) / 128,
            x = x0 + 0.07 * w + u * (w * 0.86 - 1)
          const i = 4 * (row * 2048 + index * 128 + col)
          copy(albedo.data, i, source, x, y, 255)
          copy(normals.data, i, grooves, x, y, 255)
        }
      }
      if (miss > 72) throw Error('Missing ' + miss + ' rows on blade ' + index)
    }
    for (const [name, image] of [
      ['cuticle', albedo],
      ['veins', normals],
    ]) {
      ctx.putImageData(image, 0, 0)
      const blob = await atlas.convertToBlob({ type: 'image/webp', quality: 0.94 })
      if (blob.type !== 'image/webp') throw Error('WebP encoder unavailable')
      const url = await new Promise((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => resolve(reader.result)
        reader.onerror = reject
        reader.readAsDataURL(blob)
      })
      await window.saveMap(name, url.split(',')[1])
    }
    return coverage
  })()
}
const browser = await chromium.launch({ channel: 'chrome', chromiumSandbox: true })
try {
  const page = await browser.newPage()
  await page.route('**/*', (route) => {
    const { origin, pathname } = new URL(route.request().url())
    if (origin !== 'http://localhost') return route.abort()
    if (pathname === '/')
      return route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>D21</title>' })
    const match = /^\/files\/([0-6])$/.exec(pathname)
    return match ? route.fulfill({ path: paths[+match[1]] }) : route.abort()
  })
  await page.exposeFunction('saveMap', (name, b64) => {
    assert.ok(['cuticle', 'veins'].includes(name))
    const bytes = Buffer.from(b64, 'base64')
    writeFileSync(resolve(output, name + '.webp'), bytes)
    console.log(name, bytes.length, createHash('sha256').update(bytes).digest('hex'))
  })
  await page.goto('http://localhost/')
  console.log('Leaf texels above 50% opacity', await page.evaluate(sampleMaterials))
} finally {
  await browser.close()
}
