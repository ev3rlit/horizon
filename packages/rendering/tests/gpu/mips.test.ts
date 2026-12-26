import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { unpack } from '../../tools/images'
import { openSession } from '../../tools/session'
import type { Captured } from '../../tools/session.page'
import { levels, size } from './mips.scene'

const scene = fileURLToPath(new URL('./mips.scene.ts', import.meta.url))
type Texel = (x: number, y: number) => number[]
const add = (...parts: readonly (readonly [number, number[]])[]) =>
  parts[0][1].map((_, c) => parts.reduce((sum, [weight, values]) => sum + weight * values[c], 0))

for (const backend of ['webgpu', 'webgl2'] as const)
  test(`A pass reads several mips of one texture and writes another one on ${backend}`, async () => {
    const session = await openSession(scene, { backend, frames: 3, retain: true })
    try {
      const holds = async (id: string, mip: number, width: number, value: Texel) => {
        const { summary, base64 } = (await session.ask({ ask: 'capture', id, mip })) as Captured
        const { data } = unpack({ ...summary, base64 })
        assert.equal(summary.width, width)
        const wanted = Array.from({ length: width * width }, (_, i) =>
          value(i % width, Math.floor(i / width)),
        )
        wanted.flat().forEach((number, i) => {
          const where = `${id} mip ${mip} texel ${(i >> 2) % width},${Math.floor((i >> 2) / width)}`
          const near = Math.abs(data[i] - number) <= 1e-3 * Math.max(1, Math.abs(number))
          assert.ok(near, `${where}: ${data[i]} is not ${number}`)
        })
      }
      const chain = (mip: number): Texel => {
        if (!mip) return (x, y) => [x, y, 1, 2]
        const [near, far] = [chain(mip - 1), chain(Math.max(0, mip - 2))]
        const step = mip > 1 ? 4 : 2
        return (x, y) => add([1, near(x * 2, y * 2)], [1, far(x * step, y * step)])
      }
      const up = (mip: number): Texel => {
        const above = mip === levels - 2 ? chain(mip + 1) : up(mip + 1)
        return (x, y) => {
          const half = [x >> 1, y >> 1] as const
          return add([1, chain(mip)(x, y)], [2, chain(mip + 1)(...half)], [0.5, above(...half)])
        }
      }
      for (let mip = 0; mip < levels; mip++) await holds('mips.chain', mip, size >> mip, chain(mip))
      for (let mip = 0; mip < levels - 1; mip++) await holds('mips.up', mip, size >> mip, up(mip))
      await holds('mips.mixed', 0, size, (x, y) => {
        const sum = add(
          [1, chain(2)(x >> 2, y >> 2)],
          [10, chain(1)(x >> 1, y >> 1)],
          [100, chain(3)(x >> 3, y >> 3)],
          [0.5, up(0)(x, y)],
        )
        return [...sum.slice(0, 3), 4 + 8]
      })
      await holds('mips.sums', 0, 8, (x, y) => {
        const id = (shift: number) => ((x >> shift) + (y >> shift) * 8 + (y & 1) * 100) * (shift + 1)
        return [id(0), id(1), id(2), 4]
      })
    } finally {
      await session.close()
    }
  })
