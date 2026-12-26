import { dot, subtract } from '../../scene/math'
import type { Light, Vec3 } from '../../scene/types'
import {
  lightViews,
  placeTiles,
  viewCount,
  viewPlanes,
  wantedTexels,
  type LightView,
  type LocalLight,
  type Tile,
} from './atlas'

/** Shares the atlas and the updates of each frame among the local lights. */

export type TileSettings = Readonly<{
  resolution: number
  largest: number
  smallest: number
  lights: number
  updates: number
  density: number
}>
/** One view of a light and what its tile holds. */
export type Face = {
  view: LightView
  tile: Tile
  /** Where the light was when the tile was drawn, or null before that. */
  light: LocalLight | null
  frame: number
  stale: boolean
}
export type Entry = { size: number; faces: Face[] }
export type Tiles = {
  /** Lights with tiles. Those out of sight keep theirs while there is room. */
  entries: Map<string, Entry>
  /** Ids of the lights that may show a shadow in this frame. */
  seen: ReadonlySet<string>
  /** Tiles to draw in this frame, most urgent first. */
  updates: Readonly<{ light: LocalLight; face: Face }>[]
}
export const createTiles = (): Tiles => ({ entries: new Map(), seen: new Set(), updates: [] })

export type TileRequest = Readonly<{
  frame: number
  /** The lights of the world except the sun. */
  lights: readonly Light[]
  camera: Vec3
  /** Planes of the view relative to the camera. */
  frustum: readonly (readonly number[])[]
  pixelAngle: number
  /** Changes of casters, five numbers each, see `ScenePack.casterChanges`. */
  changes: readonly number[]
  /** A material moves its vertices, so no tile stays right for long. */
  animated: boolean
}>

/** Whether a tile drawn for one state of a light is right for another. */
const sameShape = (a: LocalLight, b: LocalLight): boolean =>
  a === b ||
  (a.kind === b.kind &&
    a.position.every((v, i) => v === b.position[i]) &&
    a.range === b.range &&
    (a.kind !== 'spot' ||
      b.kind !== 'spot' ||
      (a.outer === b.outer && a.direction.every((v, i) => v === b.direction[i]))))

/** Largest power of two up to a number, within limits. */
const tileSize = (texels: number, { smallest, largest }: TileSettings): number =>
  Math.min(largest, Math.max(smallest, 2 ** Math.floor(Math.log2(Math.max(1, texels)))))

type Wanted = Readonly<{ light: LocalLight; texels: number }>
/** Returns a tile size for every light, so that all fit the atlas together. Large tiles shrink
 * before any light goes without; what does not even fit at the smallest size is left out, least
 * important first. */
export function shareAtlas(wanted: readonly Wanted[], settings: TileSettings): number[] {
  const sizes = wanted.map(({ texels }) => tileSize(texels, settings))
  const area = (i: number) => viewCount(wanted[i].light) * sizes[i] ** 2
  let total = sizes.reduce((sum, _, i) => sum + area(i), 0)
  while (total > settings.resolution ** 2) {
    const widest = Math.max(...sizes)
    if (widest <= settings.smallest) {
      total -= area(sizes.length - 1)
      sizes.pop()
    } else {
      const at = sizes.lastIndexOf(widest)
      total -= area(at)
      sizes[at] /= 2
      total += area(at)
    }
  }
  return sizes
}

/** Moves the atlas on by one frame. It depends only on the requests so far, so equal runs draw equal
 * tiles. */
export function scheduleTiles(state: Tiles, request: TileRequest, settings: TileSettings): void {
  const { frame, camera, frustum, pixelAngle, changes } = request
  const { entries } = state
  const ranked = request.lights
    .flatMap((light, index) => {
      if (light.kind === 'directional' || !(light.candela > 0)) return []
      const at = subtract(light.position, camera)
      const seen = frustum.every((p) => dot([p[0], p[1], p[2]], at) + p[3] >= -light.range)
      const texels = wantedTexels(light, Math.hypot(...at), pixelAngle, settings.density)
      // Whoever has tiles keeps them against a light that is hardly more important, or two lights
      // at the limit would take turns.
      return [{ light, index, seen, texels, weight: texels * (entries.has(light.id) ? 1.25 : 1) }]
    })
    .sort((a, b) => Number(b.seen) - Number(a.seen) || b.weight - a.weight || a.index - b.index)
  const known = new Map(ranked.map((item, rank) => [item.light.id, { ...item, rank }]))
  for (const [id, { faces }] of entries) {
    const now = known.get(id)
    if (!now || viewCount(now.light) !== faces.length) entries.delete(id)
  }
  const visible = ranked.filter((item) => item.seen).slice(0, settings.lights)
  const sizes = shareAtlas(visible, settings)
  const wanted = visible.slice(0, sizes.length)
  const seen = new Set(wanted.map(({ light }) => light.id))
  state.seen = seen
  // Nobody would keep the tiles of a light in sight up to date that is not among them.
  for (const { light } of ranked)
    if (known.get(light.id)!.seen && !seen.has(light.id)) entries.delete(light.id)

  /** Finds room of a size. Tiles of lights that nobody sees now are kept only as long as nobody else
   * needs their place. */
  const place = (light: LocalLight, size: number): boolean => {
    for (;;) {
      const used = [...entries].flatMap(([id, { faces }]) =>
        id === light.id ? [] : faces.map(({ tile }) => tile),
      )
      const tiles = placeTiles(settings.resolution, used, size, viewCount(light))
      if (tiles) {
        const views = lightViews(light, size)
        const faces = tiles.map((tile, i): Face => ({
          view: views[i],
          tile,
          light: null,
          frame: -1,
          stale: true,
        }))
        entries.set(light.id, { size, faces })
        return true
      }
      const spare = [...entries.keys()]
        .filter((id) => id !== light.id && !seen.has(id))
        .sort((a, b) => known.get(b)!.rank - known.get(a)!.rank)[0]
      if (spare === undefined) return false
      entries.delete(spare)
    }
  }
  const undrawn = () =>
    wanted.reduce(
      (sum, { light }) => sum + (entries.get(light.id)?.faces.filter((face) => !face.light).length ?? 0),
      0,
    )
  const crowded = wanted.some(({ light }) => !entries.has(light.id))
  wanted.forEach(({ light, texels }, rank) => {
    const entry = entries.get(light.id)
    const size = sizes[rank]
    if (!entry || size === entry.size) return
    // A light is without a shadow until its new tiles are drawn, so no more move than this frame
    // can draw, and none for a small gain.
    const before = undrawn()
    if (before > 0 && before + entry.faces.length > settings.updates) return
    const ratio = texels / entry.size
    if (size < entry.size ? crowded || ratio < 0.7 : ratio > 2.8) place(light, size)
  })
  const waiting = wanted.filter(
    ({ light }, rank) => !entries.has(light.id) && !place(light, sizes[rank]),
  )
  // All sizes together fit, so once they are right only gaps can be in the way. From large to small,
  // aligned tiles leave none.
  if (waiting.length && wanted.every(({ light }, i) => (entries.get(light.id)?.size ?? 0) <= sizes[i])) {
    entries.clear()
    wanted
      .map(({ light }, i) => ({ light, size: sizes[i] }))
      .sort((a, b) => b.size - a.size)
      .forEach(({ light, size }) => place(light, size))
  }

  const due: { light: LocalLight; face: Face; urgency: number; order: number }[] = []
  for (const { light, rank } of known.values()) {
    for (const face of entries.get(light.id)?.faces ?? []) {
      face.stale ||=
        !face.light ||
        !sameShape(face.light, light) ||
        request.animated ||
        touched(face.view, light, changes)
      if (!face.stale || !seen.has(light.id)) continue
      const urgency = face.light ? (frame - face.frame) / (1 + rank) : Infinity
      due.push({ light, face, urgency, order: due.length })
    }
  }
  due.sort((a, b) => (a.urgency === b.urgency ? a.order - b.order : b.urgency - a.urgency))
  state.updates = due.slice(0, settings.updates).map(({ light, face }) => ({ light, face }))
  for (const { light, face } of state.updates) {
    const { size, faces } = entries.get(light.id)!
    face.view = lightViews(light, size)[faces.indexOf(face)]
    Object.assign(face, { light, frame, stale: false })
  }
}

/** Whether a change of a caster can be seen in a view of a light. */
function touched(view: LightView, light: LocalLight, changes: readonly number[]): boolean {
  if (!changes.length) return false
  const planes = viewPlanes(view, light.position, light.range, [0, 0, 0])
  for (let at = 0; at < changes.length; at += 5) {
    const [x, y, z, radius] = changes.slice(at, at + 4)
    if (radius === Infinity) return true
    if (planes.every((p) => dot([p[0], p[1], p[2]], [x, y, z]) + p[3] >= -radius)) return true
  }
  return false
}
