import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { difference, unpack, type Picture } from '../../tools/images'
import { openSession } from '../../tools/session'
import type { Captured } from '../../tools/session.page'
import { pointsAt } from './acme'

const backends = ['webgpu', 'webgl2'] as const
const sceneFile = (name: string) => fileURLToPath(new URL(`./${name}.scene.ts`, import.meta.url))
type Ask = <T = any>(
  question: Parameters<Awaited<ReturnType<typeof openSession>>['ask']>[0],
) => Promise<T>
async function draw<T>(
  name: string,
  backend: 'webgpu' | 'webgl2',
  frames: number,
  use: (ask: Ask) => T,
) {
  const session = await openSession(sceneFile(name), { backend, frames, retain: true })
  try {
    return await use(session.ask as Ask)
  } finally {
    await session.close()
  }
}
const pixels = async (ask: Ask, id: string, place: { mip?: number; layer?: number } = {}) => {
  const { summary, base64 } = await ask<Captured>({ ask: 'capture', id, ...place })
  return unpack({ ...summary, base64 })
}

test('A package from outside does what the engine does, on both backends', async () => {
  const frames = 13
  const time = (frames - 1) / 60
  const pictures: Picture[] = []
  for (const backend of backends)
    await draw('acme', backend, frames, async (ask) => {
      // A slot of its own that another feature fills, a host pass, inputs and a slow cycle.
      const map = await pixels(ask, 'acme.map')
      let worst = 0
      for (let y = 0; y < 32; y++)
        for (let x = 0; x < 64; x++) {
          const sum = pointsAt(time).reduce(
            (all, [px, py, , r]) => all + Math.max(0, 1 - Math.hypot(x - px, y - py) / r),
            0,
          )
          const tick = Math.floor(time * 10 + 0.001)
          const wanted = [...[0.25, 0.5, 1].map((c) => c * sum * 2), tick]
          wanted.forEach((value, c) => {
            worst = Math.max(worst, Math.abs(map.data[(y * 64 + x) * 4 + c] - value))
          })
        }
      assert.ok(worst < 5e-3, `${backend} is off by ${worst}`)
      const view = await ask<Captured>({ ask: 'capture', id: 'acme.view' })
      assert.equal(view.summary.kind, 'view')
      assert.ok(view.summary.maximum[2] > 0.9)
      const timings = await ask({ ask: 'inspect', topic: 'timings' })
      assert.equal(timings.metrics['acme.uploads'], 1)
      const [slot] = await ask({ ask: 'explain', id: 'acme.falloff' })
      assert.match(slot.because.join(), /acme\.soft fills it/)
      pictures.push(await pixels(ask, 'frame'))
    })
  const same = difference(pictures[0], pictures[1])
  assert.ok(same.mean < 0.1 && same.p99 <= 1, JSON.stringify(same))
  // Its material, tone map and overlay all changed the picture of the engine.
  const plain = await draw('foundation', 'webgpu', frames, (ask) => pixels(ask, 'frame'))
  assert.ok(difference(pictures[0], plain).mean > 5)
})

for (const backend of backends)
  test(`Copies, readbacks and clears reach exactly their texels on ${backend}`, async () => {
    await draw('copies', backend, 8, async (ask) => {
      const holds = async (
        id: string,
        place: { mip?: number; layer?: number },
        size: number,
        value: (x: number, y: number) => number[],
      ) => {
        const found = await pixels(ask, id, place)
        assert.deepEqual([found.width, found.height], [size, size], id)
        const wanted = Array.from({ length: size * size }, (_, i) =>
          value(i % size, Math.floor(i / size)),
        )
        assert.deepEqual(Array.from(found.data), wanted.flat(), `${id} ${JSON.stringify(place)}`)
      }
      const mip = (level: number) => (x: number, y: number) => [x, y, level, 7]
      await holds('copies.small', {}, 4, mip(1))
      await holds('copies.stack', { mip: 1, layer: 2 }, 4, mip(1))
      for (const layer of [0, 1])
        await holds('copies.stack', { mip: 1, layer }, 4, () => Array<number>(4).fill(20 + layer))
      await holds('copies.back', {}, 4, mip(1))
      for (const level of [0, 1]) await holds('copies.whole', { mip: level }, 8 >> level, mip(level))
      await holds('copies.seen', {}, 1, () => [3, 1, 1, 7])
      await holds('part.color', {}, 8, (x) => (x < 4 ? [2, 2, 2, 2] : [0.25, 0.5, 0.75, 1]))
    })
  })
