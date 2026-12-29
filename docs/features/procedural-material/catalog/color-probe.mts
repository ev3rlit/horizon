// A small fixed coupon for the original palette and roughness check.
// There is no parameter fitting here.
import { restoreMaterial, type MaterialTile } from '@everlight/rendering/material'
import type { CatalogEntry } from '../../../../examples/rendering/materials/catalog/entries'

export const target = (e: CatalogEntry) => [...e.palette![1], e.roughness!]
export const distance = (a: number[], b: number[]) =>
  Math.sqrt(a.reduce((sum, x, i) => sum + (x - b[i]) ** 2, 0))
export const fixed = (v: number) => Number(v.toFixed(6))
export const grid = 24

export function colorProbe(tile: MaterialTile) {
  if (tile.width !== grid || tile.height !== grid) throw Error('Unexpected coupon size')
  const values = Array.from({ length: grid * grid }, (_, i) => restoreMaterial(tile, i))
  const luma = (x: (typeof values)[number]) =>
    x.color[0] * 0.2126 + x.color[1] * 0.7152 + x.color[2] * 0.0722
  const sorted = values.filter((p) => p.alpha > 0).sort((a, b) => luma(a) - luma(b))
  const center = sorted.slice(Math.floor(0.42 * sorted.length), Math.ceil(0.58 * sorted.length))
  if (!center.length) return { vector: null, tile }
  const average = (f: (p: (typeof values)[number]) => number) =>
    center.reduce((s, p) => s + f(p), 0) / center.length
  const vector = [
    ...[0, 1, 2].map((i) => average((p) => p.color[i])),
    sorted.reduce((s, p) => s + p.roughness, 0) / sorted.length,
  ]
  return { vector, tile }
}
