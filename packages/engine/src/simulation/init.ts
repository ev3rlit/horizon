import { z } from 'zod'
import { startStream, nextStream, sampleStream } from '../random.js'
import { arenaConfigSchema } from './arena.js'
import { freeze } from '../declarations.js'

export const configSchema = z.strictObject({
  seed: z.uint32(),
  episode: z.uint32().optional(),
  limit: z.int().positive().max(1e9).optional(),
  timing: z.enum(['execution', 'fixed']).optional(),
  arena: arenaConfigSchema.optional(),
  layout: z
    .strictObject({ count: z.int().min(0).max(64), radius: z.number().positive().max(10).optional() })
    .optional(),
})
export type Config = z.infer<typeof configSchema>
export type Initialization = ReturnType<typeof initialize>

/** Resolve the episode key and freeze generated settings before any game rule runs. */
export function initialize(value: Config, nextEpisode = 1) {
  const config = configSchema.parse(value)
  const { seed, episode = nextEpisode, arena = {}, layout } = config
  z.uint32().parse(episode)
  if (layout && arena.obstacles) throw Error('simulation.layout')
  const key = 'arena-v1/' + episode + '/'
  const stream = (name: string) => startStream(seed, key + name)
  const streams = {
    layout: stream('layout'),
    spawn: stream('spawn'),
    combat: stream('combat'),
    setup: stream('setup'),
  }
  const sample = (id: keyof typeof streams) => sampleStream((streams[id] = nextStream(streams[id])))
  const distance = 0.4 + sample('spawn') * 0.2
  const blue = arena.positions?.blue ?? { x: -distance, y: 0 }
  const red = arena.positions?.red ?? { x: distance, y: 0 }
  const friction = arena.friction ?? 0.8 + sample('layout') * 0.4
  const dashCost = arena.dashCost ?? 15 + Math.floor(sample('setup') * 11)
  let attempts = 0,
    fallback = false,
    obstacles = arena.obstacles ?? []
  // Keep a clear straight path between the two spawns, including fighter radius.
  // A conservative rejection can only lead to the documented open fallback.
  if (layout) {
    const radius = layout.radius ?? 0.35
    const dx = red.x - blue.x,
      dy = red.y - blue.y
    const clear = ({ x, y }: { x: number; y: number }) => {
      const t = Math.min(
        1,
        Math.max(0, ((x - blue.x) * dx + (y - blue.y) * dy) / (dx * dx + dy * dy || 1)),
      )
      return (
        Math.abs(x) + radius < 10 &&
        Math.abs(y) + radius < 10 &&
        Math.hypot(x - blue.x - t * dx, y - blue.y - t * dy) > radius + 0.2
      )
    }
    do {
      attempts++
      obstacles = Array.from({ length: layout.count }, () => ({
        x: sample('layout') * 18 - 9,
        y: sample('layout') * 18 - 9,
        radius,
      }))
      fallback = !obstacles.every(clear)
    } while (fallback && attempts < 8)
    if (fallback) obstacles = []
  }
  const settings = arenaConfigSchema.parse({
    ...arena,
    seed: arena.seed ?? streams.combat >>> 0,
    friction,
    dashCost,
    positions: { blue, red },
    obstacles,
  })
  return freeze({
    version: 1 as const,
    config: { ...config, episode, limit: config.limit ?? 1200 },
    settings,
    streams,
    attempts,
    fallback: fallback ? 'no-clear-path' : null,
  })
}
