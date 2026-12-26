import type { HostContext, HostModule, InputValue } from '../../host/types'
import { fault } from '../../ir/fault'
import type { Id } from '../../ir/types'
import { createTable, type Table } from '../../scene/table'
import { cross, dot, normalize, scaleVector, splitPosition, subtract, transform } from '../../scene/math'
import { sunOf } from '../../scene/pack'
import type { Vec3 } from '../../scene/types'
import { viewMatrix, viewPlanes, type LightView, type LocalLight } from './atlas'
import { windowCenter, windowMatrix, windowPlanes } from './cascades'
import { lightBuffer, tileBuffer } from './local'
import { validateCasterLayers } from './layers'
import { advanceSun, createSun, isAnimated, type Cascade, type SunSettings, type SunState } from './sun'
import { createTiles, scheduleTiles, type Face, type Tiles, type TileSettings } from './tiles'

type LocalSettings = TileSettings & Readonly<{ near: number }>
type LocalState = { frame: number; plan: unknown; world: string; tiles: Tiles }
type State = { sun: SunState; local: LocalState; tables: { tiles: Table; lights: Table } | null }

/** Reads the options that a feature of the document was built with. */
function optionsOf<T>(context: HostContext, feature: string): T | null {
  const found = context.plan.document.features.find((item) => item.id === feature)
  if (!found) return null
  return Object.fromEntries(
    Object.entries(found.parameters).map(([key, { value }]) => [key, value]),
  ) as T
}
const stateOf = (context: HostContext): State =>
  context.state('view', () => ({
    sun: createSun(),
    local: { frame: -1, plan: null, world: '', tiles: createTiles() },
    tables: null,
  }))

/** Casters farther from a point than this do not widen the search for its penumbra, m. */
const farthestPenumbra = 500
const bit = (value: boolean) => (value ? 1 : 0)
/** A fixed point near a map, as shaders get it: whole cells and 32-bit metres. */
function anchorOf(p: Vec3) {
  const { cell, local } = splitPosition(p)
  const origin = local.map(Math.fround) as unknown as Vec3
  const exact = cell.map((c, i) => c * 1024 + origin[i]) as unknown as Vec3
  return { cell, origin, exact }
}

function sunState(context: HostContext): SunState | null {
  const settings = optionsOf<SunSettings>(context, 'shadow.cascaded')
  if (!settings) return null
  const { sun } = stateOf(context)
  if (sun.plan !== context.plan) validateCasterLayers(context.plan)
  if (sun.frame !== context.frame || sun.plan !== context.plan) advanceSun(context, sun, settings)
  return sun
}
/** What the passes of one cascade ask for. */
const cascadeInputs: Record<
  string,
  (item: Cascade, context: HostContext, state: SunState) => InputValue
> = {
  update: ({ update }) => bit(update),
  still: ({ still }) => bit(still),
  moving: ({ update }, _, { dynamic }) => bit(update && dynamic),
  planes: ({ window }, { camera }) => windowPlanes(window, camera.position).flat(),
  cell: ({ window }) => anchorOf(windowCenter(window)).cell,
  origin: ({ window }) => anchorOf(windowCenter(window)).origin,
  // The matrix makes up for the rounding of the anchor.
  matrix: ({ window }) => windowMatrix(window, anchorOf(windowCenter(window)).exact),
}

const localSettings = (context: HostContext) => optionsOf<LocalSettings>(context, 'shadow.local')
function localState(context: HostContext): LocalState | null {
  const settings = localSettings(context)
  if (!settings) return null
  const { local } = stateOf(context)
  const { frame, plan, world, camera, renderSize } = context
  if (local.plan !== plan || local.world !== world.id)
    // Another plan may have made the atlas anew.
    Object.assign(local, { plan, world: world.id, tiles: createTiles(), frame: -1 })
  if (local.frame === frame) return local
  const changes = context.input('shadow.casters.changes') as readonly number[]
  const planes = context.input('camera.frustum') as readonly number[]
  scheduleTiles(
    local.tiles,
    {
      frame,
      lights: world.lights,
      camera: camera.position,
      frustum: Array.from({ length: 6 }, (_, i) => planes.slice(i * 4, i * 4 + 4)),
      pixelAngle: (2 * Math.tan(camera.fov / 2)) / renderSize[1],
      changes,
      animated: isAnimated(plan),
    },
    settings,
  )
  local.frame = frame
  context.measure('render.shadow.tiles.drawn', local.tiles.updates.length)
  return local
}
type Update = Readonly<{ light: LocalLight; face: Face }>
/** What the passes ask for that draw one tile. */
const tileInputs: Record<string, (update: Update, context: HostContext, near: number) => InputValue> = {
  active: () => 1,
  rectangle: ({ face: { tile } }) => [tile.x, tile.y, tile.size, tile.size],
  planes: ({ light, face }, { camera }) =>
    viewPlanes(face.view, light.position, light.range, camera.position).flat(),
  cell: ({ light }) => anchorOf(light.position).cell,
  origin: ({ light }) => anchorOf(light.position).origin,
  matrix: ({ light, face }, _, near) =>
    viewMatrix(face.view, light.position, near, anchorOf(light.position).exact),
}
/** What they get when there is nothing to draw. The size of a tile is never 0. */
const idle: Record<string, InputValue> = {
  active: 0,
  rectangle: [0, 0, 1, 1],
  planes: new Array<number>(24).fill(0),
  cell: [0, 0, 0],
  origin: [0, 0, 0],
  matrix: new Array<number>(16).fill(0),
}

/** Half the axes of a glowing body, m. A ball is a disc that faces the view. */
function glow(light: LocalLight, view: LightView): Readonly<{ wide: Vec3; tall: Vec3 }> {
  if (light.kind !== 'rectangle') {
    const radius = light.radius ?? 0
    return { wide: scaleVector(view.right, radius), tall: scaleVector(view.up, radius) }
  }
  const forward = normalize(light.direction)
  const right = normalize(subtract(light.right, scaleVector(forward, dot(light.right, forward))))
  return {
    wide: scaleVector(right, light.width / 2),
    tall: scaleVector(cross(right, forward), light.height / 2),
  }
}

/** Tells the shaders where the tiles of every light lie. */
function upload(context: HostContext): void {
  const local = localState(context)!
  const { near } = localSettings(context)!
  const state = stateOf(context)
  const tables = (state.tables ??= { tiles: createTable(tileBuffer), lights: createTable(lightBuffer) })
  const sun = sunOf(context.world)
  let next = 0
  const lights = context.world.lights.filter((light) => light !== sun)
  lights.forEach((light, index) => {
    const { entries, seen } = local.tiles
    const faces = (seen.has(light.id) && entries.get(light.id)?.faces) || []
    // Half a cube would leak, so a light has all of its tiles or none.
    const whole = faces.length > 0 && faces.every((face) => face.light)
    tables.lights.put(index, { first: whole ? next : 0, faces: whole ? faces.length : 0 })
    if (!whole) return
    for (const { view, tile, light: drawn } of faces) {
      const { cell, origin } = anchorOf(drawn!.position)
      tables.tiles.put(next++, {
        cell,
        position: origin,
        scale: 1 / view.tangent,
        near,
        right: view.right,
        up: view.up,
        forward: view.forward,
        ...glow(drawn!, view),
        square: bit(drawn!.kind === 'rectangle'),
        size: tile.size,
        left: tile.x,
        top: tile.y,
      })
    }
  })
  for (const [table, { id }] of [
    [tables.tiles, tileBuffer],
    [tables.lights, lightBuffer],
  ] as const) {
    table.markAll()
    table.flush((offset, data) => context.writeBuffer(id, offset, data))
  }
}

export type ShadowHostOptions = Readonly<{
  /** Inputs of other host modules that tell which casters changed since the frame before, for features
   * that draw casters of their own into the maps. Each change is five numbers: the middle and the
   * radius of a sphere around the old and the new place in the world, m, and then 1 when it is
   * drawn into `shadow.still` and 0 when only into `shadow.cascades` or `shadow.atlas`. An infinite
   * radius means everything. */
  changes?: readonly Id[]
}>
/** Each sphere must be present, including its flag. An infinite radius dirties the entire map. */
function validChanges(value: InputValue): value is readonly number[] {
  if (!Array.isArray(value) || value.length % 5 !== 0) return false
  for (let i = 0; i < value.length; i += 5) {
    const radius = value[i + 3]
    const still = value[i + 4]
    if (
      !Number.isFinite(value[i]) ||
      !Number.isFinite(value[i + 1]) ||
      !Number.isFinite(value[i + 2]) ||
      typeof radius !== 'number' ||
      !(radius >= 0) ||
      (still !== 0 && still !== 1)
    )
      return false
  }
  return true
}
/** Reads one of the inputs that `shadowHost` was given. */
function changesFrom(context: HostContext, id: Id): readonly number[] {
  const value = context.input(id)
  if (!validChanges(value))
    throw fault(
      'casterChanges',
      ['inputs', id],
      `${id} must be a list with five numbers for each changed caster: x, y, z, radius, still.`,
      { input: id, length: Array.isArray(value) ? value.length : null },
      'runtime',
    )
  return value
}

/** Supplies the inputs of `cascadedShadows` and `localShadows`: where every map lies, and whether
 * it is drawn in this frame. Give it to `createRenderer` beside `sceneHost`. */
export function shadowHost({ changes = [] }: ShadowHostOptions = {}): HostModule {
  const cascades =
    (get: (item: Cascade, context: HostContext) => readonly number[]) =>
    (context: HostContext): InputValue =>
      sunState(context)!.cascades.flatMap((item) => get(item, context))
  return {
    id: 'shadow',
    inputs: {
      /** Every change of a caster since the frame before, from the scene and from `changes`. */
      'shadow.casters.changes': (context) =>
        ['scene.casters.changes', ...changes].flatMap((id) => changesFrom(context, id)),
      /** From positions relative to the camera to clip space, one matrix per cascade. */
      'shadow.cascades.matrices': cascades(({ window }, { camera }) =>
        windowMatrix(window, camera.position),
      ),
      /** Middle and radius of the sphere that a cascade covers, in clip space, and its radius divides
       * the range of the depth into the last number. */
      'shadow.cascades.areas': cascades(({ window, sphere }) => {
        const [x, y] = transform(windowMatrix(window, [0, 0, 0]), [...sphere.center, 1])
        return [x, y, sphere.radius / window.half, (window.above + window.below) / sphere.radius]
      }),
      /** Half the width, range of the depth and width of a texel, all in m, and the largest
       * distance between a point and a caster whose penumbra is looked for, m. */
      'shadow.cascades.scales': cascades(({ window }) => [
        window.half,
        window.above + window.below,
        window.texel,
        Math.min(window.above, farthestPenumbra),
      ]),
      'shadow.cascades.distance': (context) => sunState(context)!.distance,
    },
    input(id, context) {
      const [, kind, number, what] = /^shadow\.(cascade|update)(\d+)\.(\w+)$/.exec(id) ?? []
      if (kind === 'cascade' && Object.hasOwn(cascadeInputs, what)) {
        const state = sunState(context)
        const cascade = state?.cascades[Number(number)]
        return cascade && cascadeInputs[what](cascade, context, state)
      }
      if (kind === 'update' && Object.hasOwn(tileInputs, what)) {
        const update = localState(context)?.tiles.updates[Number(number)]
        return update ? tileInputs[what](update, context, localSettings(context)!.near) : idle[what]
      }
      return undefined
    },
    operations: { 'shadow.local.upload': upload },
  }
}
