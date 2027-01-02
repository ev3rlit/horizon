import assert from 'node:assert/strict'
import { before, describe, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { savePicture, unpack, type Picture } from '../../tools/images'
import { openSession } from '../../tools/session'
import type { Captured } from '../../tools/session.page'
import { evaluateField } from './field.kit'
import {
  names,
  probeEye,
  probeInput,
  probeInputs,
  probeOffset,
  probeRaster,
  probes,
  probeSize,
} from './field.probes'

const backends = ['webgpu', 'webgl2'] as const
const pictures = {} as Record<(typeof backends)[number], Record<string, Picture>>
before(async () => {
  // Each browser session owns the same exclusive device lock until close().
  for (const backend of backends) {
    const file = fileURLToPath(new URL('./field.scene.ts', import.meta.url))
    const session = await openSession(file, { backend, frames: 3, retain: true })
    try {
      pictures[backend] = {}
      for (const name of [...names, 'baked', 'coarse']) {
        const { summary, base64 } = (await session.ask({
          ask: 'capture',
          id: `out.${name}`,
        })) as Captured
        pictures[backend][name] = unpack({ ...summary, base64 })
      }
    } finally {
      await session.close()
    }
  }
  const sheet = ['fbm', 'ridged', 'billow', 'cells', 'path', 'raster', 'shifted', 'curl']
  for (const name of sheet)
    savePicture(
      fileURLToPath(new URL(`../../../../artifacts/rendering/p2/field-${name}.png`, import.meta.url)),
      pictures.webgpu[name],
      (texel) => texel.map((value) => value * 0.5 + 0.5),
    )
})

const sources = {
  inputs: probeInputs,
  rasters: { 'probe.map': probeRaster },
  slots: { 'probe.input': probeInput },
}
/** Largest distance between a texture and the CPU, over all texels and components. Discontinuous
 * fields may differ where a texel lies on a jump, so `rare` says how many texels may do that. */
function compare(picture: Picture, name: string, width = 0) {
  const at = evaluateField(probes[name], sources)
  const gaps: number[] = []
  let [low, high] = [Infinity, -Infinity]
  for (let y = 0; y < probeSize; y++)
    for (let x = 0; x < probeSize; x++) {
      const p = probeOffset(x, y).map((value, i) => value + probeEye[i])
      const value = at(p[0], p[1], p[2], width)
      const numbers = typeof value === 'number' ? [value] : value
      gaps.push(
        Math.max(
          ...numbers.map((item, c) => {
            low = Math.min(low, item)
            high = Math.max(high, item)
            const gap = Math.abs(picture.data[(y * probeSize + x) * 4 + c] - item)
            assert.ok(Number.isFinite(gap), `${name} at ${x}, ${y}`)
            return gap
          }),
        ),
      )
    }
  gaps.sort((a, b) => a - b)
  return { worst: gaps.at(-1)!, most: gaps[Math.floor(gaps.length * 0.998)], spread: high - low }
}
/** Fields with jumps, whose values may differ exactly on one. */
const jumps = new Set(['cells', 'rasterNearest', 'rounded', 'shares', 'weights', 'path'])

for (const backend of backends)
  describe(`Fields on ${backend}`, () => {
    for (const name of names)
      test(`The CPU repeats ${name}`, () => {
        const { worst, most, spread } = compare(pictures[backend][name], name)
        assert.ok(spread > (name === 'host' ? 0 : 0.05), `${name} is even: ${spread}`)
        const gap = jumps.has(name) ? most : worst
        assert.ok(gap < 4e-4 * Math.max(1, spread), `${name}: ${gap} of ${spread}`)
      })
    test('A baked field equals the field between its samples', () => {
      const { data } = pictures[backend].baked
      const at = evaluateField(probes.fbm)
      let worst = 0
      for (let i = 0; i < probeSize ** 2; i++) {
        const p = probeOffset(i % probeSize, Math.floor(i / probeSize))
        // Texels are 8 m apart, and the field is asked for without details finer than that.
        const wanted = at(p[0] + probeEye[0], 0, p[2] + probeEye[2], 8) as number
        worst = Math.max(worst, Math.abs(data[i * 4] - wanted))
      }
      assert.ok(worst < 0.03, String(worst))
    })
    test('Sampling leaves out what is finer', () => {
      const same = compare(pictures[backend].coarse, 'fbm', 30)
      const other = compare(pictures[backend].coarse, 'fbm', 0)
      assert.ok(same.worst < 4e-4, JSON.stringify(same))
      assert.ok(other.worst > 0.02, JSON.stringify(other))
    })
  })
