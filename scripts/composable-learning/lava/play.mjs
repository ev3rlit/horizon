import assert from 'node:assert/strict'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { createHash } from 'node:crypto'
import { math } from 'everlight-engine/observation/analysis'
import { PNG } from 'pngjs'
import {
  bakeMaterial,
  filterMaterialMask,
  materialSpatialTile,
  restoreMaterialGraph,
  materialPrimitives,
} from '@everlight/rendering/material'
import { captures } from '../../../docs/features/procedural-material/catalog/improvement/light.mjs'

export const host = { functions: materialPrimitives, environment: { 'room@1': '1', 'finish@1': '1' } }
export const output = 'docs/features/composable-learning/texture-analysis/lava-rock'
export const materialPath = 'libraries/materials/icelandic-lava/material.json'
export const scratch = 'artifacts/ice-lava'
export function play({ bundle, render }, size = render.width) {
  const { valid, plan } = restoreMaterialGraph(bundle, host, bundle.digest).read()
  assert(valid && plan && plan.steps.every((s) => !s.reads.length && s.op !== 'imageMask'))
  assert.deepEqual(bundle.graph.source.bindings ?? [], [])
  const tile = bakeMaterial(plan.surface, { ...render, width: size, height: size })
  return decode({ bundle, render }, tile, size, plan.steps.length)
}
function decode({ bundle, render }, tile, size, steps) {
  const hash = createHash('sha256')
  for (const p of tile.planes) {
    assert(p.every(Number.isFinite))
    hash.update(p)
  }
  return {
    ao: Float32Array.from({ length: size * size }, (_, i) => tile.planes[1][4 * i + 2]),
    surface: materialSpatialTile(tile, render.extentM, bundle.digest, 'valid'),
    sha256: hash.digest('hex'),
    steps,
  }
}

const srgb = (x) => (x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055)
const byte = (x) => Math.round(255 * Math.min(1, Math.max(0, x)))
export function image(path, size, rgb, encode = true) {
  const png = new PNG({ width: size, height: size })
  for (let i = 0; i < size * size; i++) {
    for (let c = 0; c < 3; c++)
      png.data[4 * i + c] = byte(encode ? srgb(rgb[3 * i + c]) : rgb[3 * i + c])
    png.data[i * 4 + 3] = 255
  }
  writeFileSync(path, PNG.sync.write(png))
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const doc = JSON.parse(readFileSync(materialPath))
  const n = Number(process.argv[2] ?? doc.render.width)
  const gpu = process.argv[3] === '--gpu'
  const dirRoot = gpu ? scratch + '/gpu' : scratch
  let result
  if (gpu) {
    const { runGpu } = await import('./gpu.mjs')
    const raw = await runGpu({ ...doc, render: { ...doc.render, width: n, height: n } }, [29], false)
    const planes = raw.planes.map((s) => {
      const b = Buffer.from(s, 'base64')
      return new Float32Array(b.buffer, b.byteOffset, b.byteLength / 4)
    })
    result = decode(doc, { width: n, height: n, x: 0, y: 0, planes }, n, raw.steps)
  } else result = play(doc, n)
  const {
    surface: { samples: s },
    ao,
    sha256,
    steps,
  } = result
  mkdirSync(dirRoot, { recursive: true })
  const views = captures(s)
  for (const name of ['diffuse', 'directional', 'hdri'])
    image(dirRoot + '/' + name + '.png', n, views[name])
  const depth = doc.bundle.graph.source.program.compose[1].options.body.compose[0].options.depthM
  const raw = {
    albedo: s.color,
    normal: s.normal.map((x) => 0.5 + 0.5 * x),
    roughness: s.roughness,
    occlusion: ao,
    height: s.heightM.map((x) => 0.5 + x / depth),
  }
  const strip = Math.max(1, Math.round(n / 16))
  const edges = {}
  for (const [key, source] of Object.entries(raw)) {
    const channels = source.length / (n * n)
    const tiled = new Float32Array(source.length)
    for (let c = 0; c < channels; c++) {
      const channel = Float32Array.from({ length: n * n }, (_, i) => source[i * channels + c])
      const joined = filterMaterialMask(n, n, channel, [{ kind: 'seamless', width: strip }])
      for (let i = 0; i < n * n; i++) tiled[i * channels + c] = joined[i]
    }
    if (key === 'normal')
      for (let i = 0; i < tiled.length; i += 3) {
        const length = Math.hypot(tiled[i] - 0.5, tiled[i + 1] - 0.5, tiled[i + 2] - 0.5)
        assert(length > 0)
        for (let c = 0; c < 3; c++) tiled[i + c] = 0.5 + (0.5 * (tiled[i + c] - 0.5)) / length
      }
    for (const [suffix, data] of [
      ['', source],
      ['/repeat', tiled],
    ]) {
      const dir = dirRoot + suffix
      mkdirSync(dir, { recursive: true })
      const path = dir + '/' + key + '.png'
      if (channels === 3) image(path, n, data, key === 'albedo')
      else {
        const pixels = Uint16Array.from(data, (x) => Math.round(65535 * Math.min(1, Math.max(0, x))))
        writeFileSync(
          path,
          PNG.sync.write(
            { width: n, height: n, data: Buffer.from(pixels.buffer) },
            { inputColorType: 0, colorType: 0, bitDepth: 16, inputHasAlpha: false },
          ),
        )
      }
      if (key === 'height') {
        const seam = math.seam({
          width: n,
          height: n,
          values: Float64Array.from(data, (x) => (x - 0.5) * depth),
          spacing: doc.render.extentM.map((x) => x / n),
        })
        edges[suffix ? 'repeat' : 'raw'] = seam
      }
    }
  }
  writeFileSync(
    dirRoot + '/export.json',
    JSON.stringify({ n, sha256, steps, strip, edges }, null, 2) + '\n',
  )
  console.log({ n, sha256, steps })
}
