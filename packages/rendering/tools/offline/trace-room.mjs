// Browser side. Only raw product pixels and the fixed coordinates cross the
// boundary. The independent reference and acceptance decision stay in Node.
import { render } from '@everlight/rendering'
import * as tracing from '@everlight/rendering/tracing'
import { freezeFrame } from '@everlight/rendering/offline'
import { roomFrame } from '../../../../examples/rendering/demos/reference/offline.ts'
import fixture from '../../../../docs/features/rendering/offline-path-tracing/fixtures/02/d06.json' with { type: 'json' }
import criteria from '../../../../docs/features/rendering/offline-path-tracing/fixtures/02/criteria.json' with { type: 'json' }

const {
  mask,
  options: { width, height },
} = fixture
const xs = mask.map((p) => p % width),
  ys = mask.map((p) => Math.floor(p / width))
const x = Math.min(...xs),
  y = Math.min(...ys)
const region = { x, y, width: Math.max(...xs) - x + 1, height: Math.max(...ys) - y + 1 }
const indices = xs.map((xx, i) => xx - x + (ys[i] - y) * region.width)

export async function checkRoom(device, shot) {
  const variants = shot === 'all' ? ['red', 'white', 'closed'] : [shot === 'room' ? 'red' : shot]
  const rows = []
  for (const variant of variants) {
    if (!fixture.variants.some((v) => v.id === variant)) throw Error('Unknown room variant')
    const source = roomFrame(variant)
    if (source.world.instances[fixture.index]?.id !== 'porcelain')
      throw Error('D06 porcelain source moved')
    const frame = freezeFrame(source, { time: fixture.frame.time, diffuse: true, size: [width, height] })
    for (const seed of criteria.seeds) {
      const start = performance.now()
      const policy = render.define(
        'room.raw',
        tracing.path(256, seed),
        render.remove('output.spatial', 'feature'),
      )
      const plan = tracing.prepare(frame, policy, { device, region })
      const { film, sourceKey, viewKey, api, stats } = await tracing.run(plan)
      const raw = [],
        mean = [0, 0, 0]
      let wrongId = 0,
        relativeResidual = 0
      const layers = [film.emission, film.direct, film.indirect]
      for (const i of indices) {
        if (film.instance[i] !== fixture.index) wrongId++
        for (const [l, a] of layers.entries())
          for (let c = 0; c < 3; c++) {
            const value = a[3 * i + c]
            raw.push(value)
            mean[l] += value / (indices.length * 3)
          }
        for (let c = 0; c < 3; c++) {
          const j = 3 * i + c,
            v = film.radiance[j]
          relativeResidual = Math.max(
            relativeResidual,
            Math.abs(v - layers.reduce((sum, a) => sum + a[j], 0)) / Math.max(1, Math.abs(v)),
          )
        }
      }
      if (!film.counts.every((n) => n === 256) || film.spp !== 256 || stats.submissions < 2)
        throw Error('Incomplete D06 device output')
      rows.push({
        api,
        shot,
        variant,
        frame: -1,
        seed,
        spp: film.spp,
        width,
        height,
        region,
        mask,
        sourceKey,
        viewKey,
        key: film.key,
        paths: film.paths,
        hit: mask.length - wrongId,
        wrongId,
        raw,
        mean,
        relativeResidual,
        stats,
        elapsed: performance.now() - start,
      })
    }
  }
  return rows
}
