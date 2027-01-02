// Regenerate the browser thumbnails with Node 24 and cwebp:
// node --import tsx examples/rendering/materials/sphere/swatches.mts
// Add --check to compare against the checked-in atlas using the same cwebp (1.6.0).
// This offline target uses the same default declarations and seed as the live preview.
import assert from 'node:assert/strict'
import { execFile, execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { availableParallelism } from 'node:os'
import { promisify } from 'node:util'
import {
  bakeMaterial,
  encodeMaterialPng,
  restoreMaterial,
  type MaterialTile,
} from '@everlight/rendering/material'
import { catalogEntries } from '../../../../libraries/materials/catalog/entries'
import { specimen } from './specimen'

const cell = 64,
  columns = 32,
  bytes = 4 * cell * cell
const width = columns * cell,
  height = Math.ceil(catalogEntries.length / columns) * cell
const clamp = (x: number) => Math.max(0, Math.min(x, 1))

// One studio light, a cool edge strip, a floor bounce and broad reflections.
function shade(tile: MaterialTile, x: number, y: number) {
  const z = Math.sqrt(Math.max(0, 1 - x * x - y * y))
  const radial = Math.hypot(x, z)
  const u = 0.5 + Math.atan2(x, z) / Math.PI
  const v = 0.5 - Math.asin(y) / Math.PI
  const at = (q: number) => Math.min(tile.width - 1, Math.floor(tile.width * q))
  const p = restoreMaterial(tile, at(v) * tile.width + at(u))
  // Tangent basis for longitude and latitude. Limit subpixel slopes at icon size.
  const [dx, dy] = p.normal
  const tx = dx * 0.73,
    ty = dy * 0.73
  const length = Math.hypot(tx, ty, 1)
  const nx = (x + (tx * z - ty * x * y) / radial) / length
  const ny = (y + ty * radial) / length
  const nz = (z - (tx * x + ty * y * z) / radial) / length
  const l = clamp(-0.58 * nx + 0.7 * ny + 0.41 * nz)
  const r = p.displayRoughness,
    m = p.metallic
  const bounce = 0.1 + 0.045 * clamp(-ny)
  const diffuse = (bounce + 1.32 * l + 0.12 * clamp(ny)) * (1 - m) * p.occlusion
  const gloss = clamp(-0.344 * nx + 0.416 * ny + 0.842 * nz) ** (2 / (0.025 + r ** 4))
  const strip = clamp(0.888 * nx + 0.414 * ny + 0.2 * nz) ** (2 / (0.018 + r * r * 0.23))
  const fringe = (1 - clamp(nz)) ** 4
  const environment = 0.07 + 0.13 * clamp(1 - ny) + 0.47 * clamp(ny * 2 + 0.12) + 0.68 * l
  const highlight = (6.5 * gloss + 2.45 * strip) / (1 + 7 * r * r)
  const light = [0, 1, 2].map((k) => {
    const base = p.color[k]
    const reflection = m * base + (1 - m) * 0.04
    return (
      (base * diffuse +
        reflection * (highlight + m * environment) +
        (0.06 + 0.17 * fringe) * strip +
        fringe * (0.085 + 0.2 * clamp(ny + nx)) * (0.9 + k * 0.1) +
        p.emissive[k]) *
      p.alpha
    )
  })
  return [...light, p.alpha]
}
function byte(linear: number) {
  const t = linear <= 0.65 ? linear : 1 - 0.35 * Math.exp(-(linear - 0.65) / 0.35)
  return Math.round(255 * (t <= 0.0031308 ? 12.92 * t : 1.055 * t ** (1 / 2.4) - 0.055))
}
function sphere(index: number) {
  const { id, extentM } = catalogEntries[index]
  const pixels = Buffer.alloc(bytes)
  if (!extentM) return pixels
  const { plan, span } = specimen(id)
  assert.ok(plan && span > 0, id)
  const tile = bakeMaterial(plan.surface, { width: 80, height: 80, extentM: [span, span] })
  for (let i = 0; i < cell * cell; i++) {
    const x = (((i % cell) + 0.5) * 2) / cell - 1,
      y = 1 - ((Math.floor(i / cell) + 0.5) * 2) / cell
    if (x * x + y * y > 1.05) continue
    const sum = [0, 0, 0, 0]
    for (const ox of [-0.5, 0.5])
      for (const oy of [-0.5, 0.5]) {
        const u = x + ox / cell,
          v = y + oy / cell
        if (u * u + v * v > 1) continue
        const rgba = shade(tile, u, v)
        for (let k = 0; k < 4; k++) sum[k] += rgba[k]
      }
    if (sum[3] > 0) {
      for (let k = 0; k < 3; k++) pixels[4 * i + k] = byte(sum[k] / sum[3])
      pixels[4 * i + 3] = Math.round((255 * sum[3]) / 4)
    }
  }
  assert.ok(
    pixels.some((byte, i) => i % 4 === 3 && byte > 0),
    id,
  )
  return pixels
}
const output = Buffer.alloc(width * height * 4)
function place(index: number, pixels: Buffer) {
  assert.equal(pixels.length, bytes)
  for (let y = 0; y < cell; y++) {
    const offset = ((Math.floor(index / columns) * cell + y) * width + (index % columns) * cell) * 4
    pixels.copy(output, offset, 4 * y * cell, 4 * (y + 1) * cell)
  }
}
if (process.argv[2] === '--part') {
  for (let i = Number(process.argv[3]); i < catalogEntries.length; i += Number(process.argv[4]))
    process.stdout.write(sphere(i))
} else {
  const jobs = Math.min(5,availableParallelism(),Math.max(1,Math.floor(Number(process.env.SWATCH_JOBS)||5)))
  await Promise.all(
    Array.from({ length: jobs }, async (_, p) => {
      const { stdout } = await promisify(execFile)(
        process.execPath,
        ['--import', 'tsx', process.argv[1], '--part', String(p), String(jobs)],
        { encoding: 'buffer', maxBuffer: catalogEntries.length * bytes },
      )
      assert.equal(stdout.length, Math.ceil((catalogEntries.length - p) / jobs) * bytes)
      for (let n = 0; n < stdout.length / bytes; n++)
        place(n * jobs + p, stdout.subarray(n * bytes, (n + 1) * bytes))
    }),
  )
  const input = encodeMaterialPng({ width, height, pixels: output, encoding: 'color' })
  const webp = execFileSync('cwebp', ['-quiet', '-q', '88', '-alpha_q', '90', '-o', '-', '--', '-'], {
    input,
    maxBuffer: 4 * 1024 * 1024,
  })
  const target = new URL('swatches.webp', import.meta.url)
  if (process.argv[2] === '--check')
    assert.ok(readFileSync(target).equals(webp), 'Regenerate swatches.webp with the same cwebp version')
  else writeFileSync(target, webp)
  console.log({ width, height, bytes: webp.length })
}
