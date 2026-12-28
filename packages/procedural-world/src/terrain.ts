/** Generate an immutable driving landscape and query its engineered surface in metres.
 * @module */
import { type GroundWindow } from '@everlight/rendering/features'
import type { Recipe } from './authoring.js'
import { mainRoad, accessRoad, fail, type Alignment } from './terrain/roads.js'
import { basin, traceOutlet } from './terrain/basin.js'
import { detailWindows } from './terrain/window.js'
import { connectWash, earthwork } from './terrain/earthwork.js'
import { structures } from './terrain/parcel.js'
import { distribute } from './terrain/placement.js'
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
  modules: { key: string[]; width: number; height: number; centerZ: number; finish: string }[]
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
    parcelKey: string
    siteKey: string
    structures: ReturnType<typeof structures>
    distribution: ReturnType<typeof distribute>
    unresolved: string[][]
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
  const tiles = get('tiles'),
    facades = get('build'),
    rule = get('distribute')
  const roadKey = JSON.stringify([basinKey, alignment, parcel, grade, tiles, recipe.space])
  const parcelKey = JSON.stringify([
    alignment.reserve,
    alignment.access,
    parcel,
    facades,
    alignment.anchors.find((a) => a.id === alignment.reserve.from),
  ])
  const siteKey = JSON.stringify([roadKey, rule])
  if (previous?.roadKey === roadKey && previous.parcelKey === parcelKey && previous.siteKey === siteKey)
    return previous
  const prepare = () => {
    const main = mainRoad(alignment, previous?.main)
    const { side, junctionS } = accessRoad(main, alignment, land.original)
    const pad = { minXZ: parcel.minXZ, maxXZ: parcel.maxXZ, y: parcel.padY }
    const surface = gradeLand(land, main, side, pad, grade, alignment.crown, junctionS)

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
      ...detailWindows(surface, spec),
      culvert: connectWash(land, surface, alignment.culvertAt, grade.culvertDiameterM),
      earthwork: (step?: number) => earthwork(surface, step),
    }
  }
  const g = previous?.roadKey === roadKey ? previous : prepare()
  const yard =
    previous?.parcelKey === parcelKey ? previous.structures : structures(g, parcel, facades, alignment)
  const distribution =
    previous?.siteKey === siteKey
      ? previous.distribution
      : distribute(g, land, alignment, rule, recipe.seed)
  return {
    ...g,
    land,
    basinKey,
    roadKey,
    siteKey,
    parcelKey,
    structures: yard,
    distribution,
    buildings: yard.buildings,
    unresolved: yard.unresolved,
    sites: distribution.sites,
    obstacles: [...yard.obstacles, ...distribution.obstacles],
  }
}
