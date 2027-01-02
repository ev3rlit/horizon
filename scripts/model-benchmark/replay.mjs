// Only the submitted JSON is needed for replay. Never import producer code.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { bakeMaterial, materialSpatialTile } from '@everlight/rendering/material'
import { withGpuPage } from '../../packages/rendering/tools/gpu-page.ts'
import { unpack, grid } from './common.mjs'
import { extent } from './context.mjs'
const [input, output, mode = 'gpu'] = process.argv.slice(2)
const doc = JSON.parse(readFileSync(input))
const { surface, steps, base } = unpack(doc, extent)
const result = {
  digest: doc.bundle.digest,
  bytes: Buffer.byteLength(JSON.stringify(doc.bundle)),
  steps,
  base,
  mode,
  captures: {},
}
mkdirSync(output, { recursive: true })
function save(size, offset, tile, details) {
  assert.equal(tile.planes.length, 4)
  for (const map of tile.planes) assert.ok(map.length === size * size * 4 && map.every(Number.isFinite))
  const hash = createHash('sha256')
  for (const map of tile.planes) hash.update(map)
  const { samples, coverage } = materialSpatialTile(tile, [extent, extent], doc.bundle.digest, 'valid')
  assert.ok(!coverage || coverage.every((w) => w === 1), 'partial coverage')
  const { color, normal, roughness, heightM, metallic } = samples
  const ao = Float32Array.from(roughness, (_, i) => tile.planes[1][4 * i + 2])
  const key = size + '-' + offset
  const payload = Buffer.concat(
    [color, normal, roughness, heightM, metallic, ao].map((m) =>
      Buffer.from(m.buffer, m.byteOffset, m.byteLength),
    ),
  )
  writeFileSync(join(output, key + '.f32'), payload)
  result.captures[key] = { sha256: hash.digest('hex'), ...details }
}
// Reproduce the GPU dynamic seed convention on a private CPU sampler copy.
// The sampler reads literals, never compiled WGSL. Keep shared operands shared.
function sampleSurface(offset) {
  if (!offset) return surface
  assert.notEqual(base, null)
  const copy = structuredClone(surface)
  const seen = new Set()
  function visit(node) {
    if (seen.has(node)) return
    seen.add(node)
    if (node.op === 'fractal' || node.op === 'cells') {
      node.literals[node.literals.length - 1] += offset
      assert.ok(node.literals.at(-1) <= 1e6)
    }
    node.args.forEach(visit)
  }
  visit(copy)
  return copy
}
function cpu(size, offset = 0) {
  const plan = sampleSurface(offset)
  const t = performance.now(),
    tile = bakeMaterial(plan, grid(size, extent))
  save(size, offset, tile, { cpuMs: performance.now() - t })
}
if (['cpu', 'test', 'initial', 'master'].includes(mode)) {
  for (const n of mode === 'test'
    ? [128]
    : mode === 'initial'
      ? [512]
      : mode === 'master'
        ? [512, 1024, 256]
        : [512, 256, 1024])
    cpu(n)
  if (base !== null && mode === 'cpu') for (const offset of [1, 2]) cpu(512, offset)
} else {
  result.gpu = []
  await withGpuPage(
    'scripts/model-benchmark/device.mjs',
    async (page) => {
      for (const size of [512, 256, 1024]) {
        const info = await page.evaluate((args) => globalThis.generate(args), {
          extent,
          doc,
          size,
          repeat: size === 512,
        })
        result.gpu.push(info)
        for (const k of info.offsets) {
          const planes = []
          for (let i = 0; i < 4; i++) {
            const pieces = []
            for (let begin = 0; begin < size * size * 16; begin += 4 * 1024 * 1024) {
              const encoded = await page.evaluate(
                ({ k, i, begin }) => {
                  const a = globalThis.maps[k][i]
                  return new Uint8Array(a.buffer, a.byteOffset, a.byteLength)
                    .subarray(begin, begin + 4 * 1024 * 1024)
                    .toBase64()
                },
                { k, i, begin },
              )
              pieces.push(Buffer.from(encoded, 'base64'))
            }
            const b = Buffer.concat(pieces)
            planes.push(new Float32Array(b.buffer, b.byteOffset, b.length / 4))
          }
          const tile = { planes, width: size, height: size, x: 0, y: 0 }
          const checks = []
          if (size === 512 && k === '0') {
            for (const [x, y] of [
              [20, 63],
              [157, 381],
              [249, 249],
              [419, 70],
              [419, 394],
            ]) {
              const side = 6
              const patch = bakeMaterial(surface, {
                ...grid(size, extent),
                region: { x, y, width: side, height: side },
              })
              const e = planes.map((a, i) => {
                let max = 0
                for (let j = 0; j < side * side; j++)
                  for (let c = 0; c < 4; c++) {
                    const index = 4 * ((y + Math.floor(j / side)) * size + x + (j % side)) + c
                    max = Math.max(max, Math.abs(a[index] - patch.planes[i][4 * j + c]))
                  }
                return max
              })
              checks.push({ x, y, max: e })
            }
          }
          save(size, +k, tile, { checks })
        }
        await page.evaluate(() => {
          delete globalThis.maps
        })
      }
    },
    { tsconfig: 'tsconfig.json' },
  )
}
result.maxRssKiB = process.resourceUsage().maxRSS
writeFileSync(join(output, 'replay.json'), JSON.stringify(result, null, 2))
console.log('Replayed', Object.keys(result.captures))
