/** Generate an immutable driving landscape and query its engineered surface in metres.
 * @module */
import { type GroundWindow } from '@everlight/rendering/features'
import type { Recipe } from './authoring.js'
import { mainRoad, accessRoad, fail, type Alignment } from './terrain/roads.js'
import { basin, traceOutlet } from './terrain/basin.js'
import { detailWindows } from './terrain/window.js'
import { connectWash, earthwork } from './terrain/earthwork.js'
import { gradeLand } from './terrain/grade.js'
export type { Point, Section, Anchor, Road } from './terrain/roads.js'
export type { GroundSample, Pad } from './terrain/grade.js'
export type Site = {
  key: string[]
  family: 'boulder' | 'scrub' | 'grass' | 'gravel'
  x: number
  y: number
  z: number
  scale: number
  yaw: number
}
export type Building = {
  id: string
  x: number
  y: number
  z: number
  width: number
  depth: number
  height: number
  bayM: number
  bays: number
  finish: string
}
export type Obstacle = {
  key: string[]
  minX: number
  minZ: number
  maxX: number
  maxZ: number
  minY: number
  maxY: number
}
type Surface = ReturnType<typeof gradeLand>
export type Landscape = Surface &
  ReturnType<typeof detailWindows> & {
    land: ReturnType<typeof basin>
    basinKey: string
    roadKey: string
    sites: Site[]
    buildings: Building[]
    obstacles: Obstacle[]
    culvert: ReturnType<typeof connectWash>
    earthwork(step?: number): ReturnType<typeof earthwork>
  }

/** Generate the global land once, retaining unaffected curve spans across edits. */
export function generateTerrain(recipe: Recipe, previous?: Landscape, preview = false): Landscape {
  const get = (op: string): any =>
    recipe.nodes.find((n) => n.op === op + '@1')?.args ?? fail('reference', 'missing producer', op)
  const relief = get('relief'),
    erosion = get('erode'),
    alignment: Alignment = get('align'),
    parcel = get('parcel'),
    grade = get('grade')
  const basinKey = JSON.stringify([recipe.seed, relief, erosion, preview])
  const land =
    previous?.basinKey === basinKey ? previous.land : basin(relief, erosion, recipe.seed, preview)
  if (traceOutlet(land, land.raster) !== land.outletIndex) fail('drainage', 'missed outlet', 'wash')
  const roadKey = JSON.stringify([basinKey, alignment, parcel, grade])
  if (previous?.roadKey === roadKey) return previous
  const main = mainRoad(alignment, previous?.main)
  const { side, junctionS } = accessRoad(main, alignment, land.original)
  const pad = { minXZ: parcel.minXZ, maxXZ: parcel.maxXZ, y: parcel.padY }
  const surface = gradeLand(land, main, side, pad, grade, alignment.crown, junctionS)
  const tiles = get('tiles')
  const spec: GroundWindow = {
    space: recipe.space.id,
    revision: 0,
    centerXZ: [0, 0],
    stepM: tiles.detailStepM,
    cells: tiles.cells,
    edgeCells: tiles.edgeCells,
    protectedRadiusM: tiles.protectedM,
  }
  return {
    ...surface,
    land,
    basinKey,
    roadKey,
    sites: [],
    buildings: [],
    obstacles: [],
    ...detailWindows(surface, spec),
    culvert: connectWash(land, surface, alignment.culvertAt, grade.culvertDiameterM),
    earthwork: (step) => earthwork(surface, step),
  }
}
