import { z } from 'zod'
import { catalog, samples, type SampleId } from './catalog'

const tile = z.object({
  id: z.number().int().positive(),
  kind: z.enum(samples),
  x: z.number(),
  y: z.number(),
  fixed: z.boolean().default(false),
})
export const layout = z.array(tile).refine((list) => new Set(list.map((t) => t.id)).size === list.length)
export type Tile = z.infer<typeof tile>
export const defaultTiles: Tile[] = (['lobby', 'dossier', 'ticket', 'stats', 'buttons'] as const).map(
  (kind, i) => ({
    kind,
    id: i + 1,
    x: [0, 584, 0, 389, 777][i],
    y: i < 2 ? 0 : 382,
    fixed: false,
  }),
)
export const titleHeight = 36
export type Camera = { x: number; y: number; scale: number }
export function fit(tiles: Tile[], w: number, h: number): Camera {
  if (!tiles.length) return { x: 0, y: 0, scale: 1 }
  const x = Math.min(...tiles.map((t) => t.x)),
    y = Math.min(...tiles.map((t) => t.y))
  const width = Math.max(...tiles.map((t) => t.x + catalog[t.kind].size[0])) - x
  const height = Math.max(...tiles.map((t) => t.y + catalog[t.kind].size[1] + titleHeight)) - y
  const scale = Math.min(1.6, Math.max(1, w - 48) / width, Math.max(1, h - 48) / height)
  return { x: (w - width * scale) / 2 - x * scale, y: (h - height * scale) / 2 - y * scale, scale }
}
export function zoom(view: Camera, factor: number, x: number, y: number): Camera {
  const scale = Math.max(0.12, Math.min(3, view.scale * factor))
  return {
    scale,
    x: x - ((x - view.x) * scale) / view.scale,
    y: y - ((y - view.y) * scale) / view.scale,
  }
}
export function insert(tiles: Tile[], kind: SampleId, x: number, y: number, fixed = false): Tile[] {
  return [...tiles, { kind, id: Math.max(0, ...tiles.map((t) => t.id)) + 1, x, y, fixed }]
}
