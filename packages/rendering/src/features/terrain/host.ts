import type { HostContext, HostModule } from '../../host/types'
import { fail } from '../../ir/fault'
import type { Id } from '../../ir/types'
import { changedRegion, hostRaster, type Raster, type Region } from '../field'

import {
  choosePatches,
  clearance,
  createRelief,
  layoutOf,
  rangesOf,
  updateRelief,
  type LayoutOptions,
  type Patch,
  type Ranges,
  type Relief,
} from './levels'
import { heightsId, type TerrainFilter } from './resources'

export type TerrainHostOptions = Readonly<{
  /** Id of the material that covers the ground. The document has it in the set `terrain`. */
  material: Id
}>
type Settings = LayoutOptions & Readonly<{ patches: number; relief: number; filter?: TerrainFilter }>
/** What follows from the heights. All views of a world share it. */
type Ground = {
  raster: Raster | null
  settings: string
  relief: Relief | null
  revision: number
  /** The latest changes for shadow maps, with the revision that each led to. */
  changes: readonly Readonly<{ revision: number; change: readonly number[] }>[]
}
type View = {
  /** Revisions of the ground in the frame before and in the frame that was asked for last. */
  told: { frame: number; before: number; now: number }
  revision: number
  limit: number
  ranges: Ranges | null
  patches: readonly Patch[]
  grid: number | null
}

const settingsOf = (context: HostContext): Settings => {
  const found = context.plan.document.features.find((item) => item.id === 'terrain')
  if (!found)
    fail('missingTerrain', ['features'], 'terrainHost needs the feature terrain', {}, 'validation')
  return Object.fromEntries(
    Object.entries(found.parameters).map(([key, { value }]) => [key, value]),
  ) as Settings
}
function groundOf(context: HostContext): Ground & { raster: Raster; relief: Relief } {
  const ground = context.state('world', (): Ground => ({
    raster: null,
    settings: '',
    relief: null,
    revision: 0,
    changes: [],
  }))
  const raster = hostRaster(context, heightsId)
  const { quads, refinement, closeDistance, filter = 'cubic' } = settingsOf(context)
  const settings = [quads, refinement, closeDistance, filter].join(' ')
  if (ground.raster === raster && ground.settings === settings)
    return ground as ReturnType<typeof groundOf>
  const layout = layoutOf(raster, { quads, refinement, closeDistance })
  if (!layout)
    fail(
      'terrainSize',
      ['rasters', heightsId],
      `The heights need a multiple of ${quads} squares along x and z, so that many samples plus 1`,
      { columns: raster.columns, rows: raster.rows, quads },
      'validation',
    )
  const known = ground.relief && ground.settings === settings && sameShape(ground.raster!, raster)
  const relief = known ? ground.relief! : createRelief(layout)
  const region = changedRegion(raster, known ? ground.raster : null)
  if (region) {
    updateRelief(relief, raster, region)
    const change = casterChange(raster, relief, region)
    ground.revision++
    ground.changes = [...ground.changes, { revision: ground.revision, change }].slice(-32)
  }
  Object.assign(ground, { raster, settings, relief })
  return ground as ReturnType<typeof groundOf>
}
const sameShape = (a: Raster, b: Raster) =>
  a.columns === b.columns && a.rows === b.rows && a.spacing === b.spacing

/** Middle and radius of what a region of samples can hide from the sun, m, in the format of
 * `scene.casters.changes`. The last number stays 0 because `terrainShadows` draws the ground into
 * `shadow.cascades` alone. */
function casterChange(raster: Raster, relief: Relief, region: Region): number[] {
  const { spacing, origin } = raster
  const top = relief.layout.top
  const [least, most] = [Math.min(...relief.low[top]), Math.max(...relief.high[top])]
  const half = [region.width, region.height].map((count) => ((count + 1) * spacing) / 2)
  return [
    origin[0] + (region.x - 1) * spacing + half[0],
    (least + most) / 2,
    origin[1] + (region.y - 1) * spacing + half[1],
    Math.hypot(...half, (most - least) / 2),
    0,
  ]
}

const viewOf = (context: HostContext): View =>
  context.state('view', (): View => ({
    ...{ revision: -1, limit: 0, ranges: null, patches: [], grid: null },
    told: { frame: -1, before: 0, now: 0 },
  }))
/** The camera in metres from the first sample. */
function eyeOf(context: HostContext, { origin }: Raster) {
  const [x, y, z] = context.camera.position
  return { x: x - origin[0], y, z: z - origin[1] }
}
const clearanceOf = (context: HostContext) => {
  const { relief, raster } = groundOf(context)
  return clearance(relief, eyeOf(context, raster), settingsOf(context).relief)
}

/** Ground that changed since the frame before, in the format of `scene.casters.changes`. */
function changesOf(context: HostContext): number[] {
  const { changes, revision } = groundOf(context)
  const { told } = viewOf(context)
  if (told.frame !== context.frame)
    Object.assign(told, { frame: context.frame, before: told.now, now: revision })
  return changes.filter((item) => item.revision > told.before).flatMap((item) => item.change)
}

function select(context: HostContext): void {
  const { relief, raster, revision } = groundOf(context)
  const settings = settingsOf(context)
  const state = viewOf(context)
  const asked = context.running!.uniforms.pixel_error as number
  const pixelAngle = (2 * Math.tan(context.camera.fov / 2)) / context.renderSize[1]
  const options = { clearance: clearanceOf(context), pad: settings.relief, limit: settings.patches }
  let error = asked
  let patches: readonly Patch[] | null = null
  // Budget first: a view that needs more patches gets larger errors, never holes.
  for (let round = 0; !patches; round++, error *= 1.25) {
    if (round === 40)
      fail(
        'terrainPatches',
        ['features', 'terrain', 'patches'],
        `${settings.patches} patches cannot cover this ground. Raise patches or quads`,
        { patches: settings.patches },
        'runtime',
      )
    const limit = error * pixelAngle
    if (state.limit !== limit || state.revision !== revision || !state.ranges) {
      state.ranges = rangesOf(relief, limit)
      Object.assign(state, { limit, revision })
    }
    patches = choosePatches(relief, state.ranges, eyeOf(context, raster), options)
    if (patches) context.measure('render.terrain.pixelError', error)
  }
  state.patches = patches
  const data = new ArrayBuffer(patches.length * patchBytes)
  const [floats, words] = [new Float32Array(data), new Int32Array(data)]
  patches.forEach(({ x, z, level, ranges }, i) => {
    const at = (i * patchBytes) / 4
    floats.set(ranges, at)
    words.set([x, z, level + settings.refinement], at + 4)
  })
  context.writeBuffer('terrain.patches', 0, new Uint8Array(data))
  context.measure('render.terrain.patches', patches.length)
}
/** Size of an element of terrain.patches: vec4f, vec2i, u32 and padding. */
const patchBytes = 32

function cull(context: HostContext): void {
  const { patches } = viewOf(context)
  const { raster } = groundOf(context)
  const { quads } = settingsOf(context)
  const { pass, uniforms } = context.running!
  const planes = uniforms.planes as readonly number[]
  const [x0, y0, z0] = context.camera.position.map((value, i) =>
    i === 1 ? value : value - raster.origin[i / 2],
  )
  const visible = new Uint32Array(patches.length)
  let count = 0
  patches.forEach(({ x, z, level, low, high }, i) => {
    const half = (quads * raster.spacing * 2 ** level) / 2
    const center = [(2 * x + 1) * half - x0, (low + high) / 2 - y0, (2 * z + 1) * half - z0]
    const tall = (high - low) / 2
    for (let p = 0; p < planes.length; p += 4) {
      const [nx, ny, nz, d] = [planes[p], planes[p + 1], planes[p + 2], planes[p + 3]]
      const distance = nx * center[0] + ny * center[1] + nz * center[2] + d
      const reach = Math.abs(nx) * half + Math.abs(ny) * tall + Math.abs(nz) * half
      if (distance + reach < 0) return
    }
    visible[count++] = i
  })
  const [list, draws] = pass.writes!.map(({ resource }) => resource)
  if (count) context.writeBuffer(list, 0, visible.subarray(0, count))
  context.writeBuffer(draws, 0, new Uint32Array([quads * quads * 6, count, 0, 0, 0]))
  context.measure(`render.terrain.drawn.${list.split('.')[1]}`, count)
}

function writeGrid(context: HostContext): void {
  const state = viewOf(context)
  const generation = context.generation('terrain.grid')
  if (state.grid === generation) return
  const { quads } = settingsOf(context)
  context.writeBuffer('terrain.grid', 0, terrainIndices(quads))
  state.grid = generation
}

/** All diagonals run from (0, 0) to (1, 1), so that a square whose odd vertices
 * slid away leaves the square of the next level. */
export function terrainIndices(quads: number): Uint32Array {
  const indices = new Uint32Array(quads * quads * 6)
  for (let z = 0, k = 0; z < quads; z++)
    for (let x = 0; x < quads; x++) {
      const [a, c] = [z * (quads + 1) + x, (z + 1) * (quads + 1) + x]
      for (const vertex of [a, c + 1, a + 1, a, c, c + 1]) indices[k++] = vertex
    }
  return indices
}

/** One material covers all of the ground, so the others of the set draw nothing. */
function covers({ plan }: HostContext, id: Id): number {
  const all = plan.document.materials.filter(({ sets }) => sets.includes('terrain'))
  if (!all.some((item) => item.id === id))
    fail(
      'missingMaterial',
      ['materials', id],
      `The document has no material ${id} in the set terrain. terrainMaterial puts one there`,
      { id, known: all.map((item) => item.id) },
      'validation',
    )
  return 1
}

/** Chooses which parts of the ground are drawn in which detail. Give it to `createRenderer` beside
 * `sceneHost` and `fieldHost({ rasters: { 'terrain.heights': … } })`. */
export function terrainHost(options: TerrainHostOptions): HostModule {
  return {
    id: 'terrain',
    inputs: {
      'terrain.eye': (context) => {
        const { x, z } = eyeOf(context, groundOf(context).raster)
        return [x, z]
      },
      'terrain.clearance': clearanceOf,
      'terrain.closeDistance': (context) => groundOf(context).relief.layout.close,
      'terrain.step': (context) => {
        const { spacing, refinement } = groundOf(context).relief.layout
        return spacing / 2 ** refinement
      },
      'terrain.top': (context) => {
        const { top, refinement } = groundOf(context).relief.layout
        return top + refinement
      },
      /** Ground that changed since the last frame, as `scene.casters.changes` tells it. */
      'terrain.casters.changes': changesOf,
      [`terrain.${options.material}.first`]: () => 0,
      [`terrain.${options.material}.count`]: (context) => covers(context, options.material),
    },
    operations: { 'terrain.grid': writeGrid, 'terrain.select': select, 'terrain.cull': cull },
  }
}
