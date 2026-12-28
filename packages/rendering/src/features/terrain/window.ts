import { attempt, compileField, EngineFault, type FieldPlan, type Result } from '../../engine'
import { fail } from '../../ir/fault'
import type { RenderPorts } from '../../ir/semantics'
import type { Document } from '../../ir/types'
import { fields, type Grid, type Raster } from '../field'
import { squareSpacing } from '../field/raster'
import type { LayoutOptions } from './levels'
import { heightsId, type TerrainFilter } from './resources'

export const detailId = 'ground.offset'
export type GroundWindow = Readonly<{
  space: string
  revision: number
  /** World position of the middle sample. */
  centerXZ: readonly [number, number]
  /** Even number of fine cells per axis. */
  cells: number
  /** Fine cell width in metres. */
  stepM: number
  /** Number of cells over which the detail fades to zero at every border. */
  edgeCells: number
  protectedRadiusM: number
}>
export type GroundInputs = Readonly<{
  base: FieldPlan
  fine: FieldPlan
  window: GroundWindow
  /** Maximum absolute detail in metres. Must match groundDocument. */
  relief?: number
}>
export type GroundCut = Readonly<{
  bed: FieldPlan
  detail: FieldPlan
  revision: number
  originXZ: readonly [number, number]
  maxOffsetM: number
}>

function check(condition: boolean, key: string, message: string): asserts condition {
  if (!condition) fail('groundWindow', ['ground', key], message)
}

/** Snap a moving focus down to the lattice of an existing window, including at negative coordinates. */
export function moveGroundWindow(
  window: GroundWindow,
  x: number,
  z: number,
  revision: number,
): GroundWindow {
  checkWindow(window)
  check(revision > window.revision, 'revision', 'A moved window needs a newer revision.')
  const center = (v: number, i: number) => {
    const origin = window.centerXZ[i]
    const steps = (v - origin) / window.stepM
    const nearest = Math.round(steps)
    // A grid line such as 0.3 / 0.1 can land one rounding error below the integer.
    // Include the origin's precision when subtracting two large coordinates.
    const tolerance = 4 * Number.EPSILON * Math.max(Math.abs(v), Math.abs(origin), Math.abs(v - origin))
    const aligned = Math.abs(v - origin - nearest * window.stepM) <= tolerance
    return origin + (aligned ? nearest : Math.floor(steps)) * window.stepM
  }
  const moved = { ...window, revision, centerXZ: [center(x, 0), center(z, 1)] as const }
  checkWindow(moved)
  return moved
}

export function checkWindow(window: GroundWindow) {
  const { space, revision, cells, stepM, edgeCells, protectedRadiusM, centerXZ } = window
  check(typeof space === 'string' && space.length > 0, 'space', 'Name the space of both fields.')
  check(
    Number.isSafeInteger(revision) && revision >= 0,
    'revision',
    'A revision is a non-negative integer.',
  )
  check(
    Array.isArray(centerXZ) && centerXZ.length === 2 && centerXZ.every(Number.isFinite),
    'centerXZ',
    'A window needs two finite coordinates.',
  )
  check(
    Number.isInteger(cells) && cells > 0 && cells % 2 === 0 && cells <= 254,
    'cells',
    'An even number of cells must fit a complete scalar field.',
  )
  check(
    Number.isFinite(stepM * cells) && Math.fround(stepM) > 0 && Number.isFinite(Math.fround(stepM)),
    'stepM',
    'A step must be positive and finite.',
  )
  check(Number.isInteger(edgeCells) && edgeCells > 0, 'edgeCells', 'At least one cell must fade out.')
  check(
    protectedRadiusM >= 0 && protectedRadiusM + edgeCells * stepM < (cells * stepM) / 2,
    'protectedRadiusM',
    'The protected disk must lie inside the unfaded square.',
  )
}

/** One scalar field for both CPU evaluation and the vertex stages of camera and light. The force
 * of clamp outside the raster is cancelled by the same continuous falloff at all four edges. */
export function detailField(window: GroundWindow) {
  const relative = fields.absolute(
    fields.subtract(fields.offset(0, 0), fields.input('terrain.detailCenter', 2)),
  )
  const distance = fields.maximum(fields.component(relative, 'x'), fields.component(relative, 'y'))
  const edge = (window.cells * window.stepM) / 2
  return fields.multiply(
    fields.raster(detailId),
    fields.smooth(fields.subtract(edge, distance), 0, window.edgeCells * window.stepM),
  )
}

const equal = (a: number, b: number) => Math.abs(a - b) <= 1e-8 * Math.max(Math.abs(a), Math.abs(b))
function grid(plan: FieldPlan, name: string, window: GroundWindow): Grid {
  const { ir } = plan
  const { x, z, space } = ir.lattice
  const spacing = squareSpacing(ir.lattice)
  check(
    space.id === window.space && space.unit === 'm' && ir.unit === 'm',
    name,
    'Heights and positions must be in metres in the same space.',
  )
  check(
    ir.filter === 'linear' && ir.edge === 'clamp' && !ir.window && !ir.padding && spacing !== null,
    name,
    'A complete linear, clamped field with square cells is required.',
  )
  check(
    plan.bounds.min >= -20000 && plan.bounds.max <= 20000,
    name,
    'The field exceeds the terrain height range.',
  )
  return { columns: x.count, rows: z.count, origin: [x.min, z.min], spacing }
}

function checkPlacement(base: Grid, detail: Grid, cells: number, step: number, refinement: number) {
  check(
    detail.rows === cells + 1 && detail.columns === cells + 1 && equal(detail.spacing, step),
    detailId,
    'The fine field must cover exactly one complete window.',
  )
  check(
    Number.isInteger(refinement) &&
      refinement >= 1 &&
      refinement <= 6 &&
      equal(step * 2 ** refinement, base.spacing),
    'refinement',
    'The step must subdivide a coarse cell by a supported power of two.',
  )
  const bounds = [base.columns - 1, base.rows - 1]
  for (let axis = 0; axis < 2; axis++) {
    const index = (detail.origin[axis] - base.origin[axis]) / step
    check(
      Math.abs(index - Math.round(index)) < 1e-6 &&
        Math.round(index) >= 0 &&
        Math.round(index) + cells <= bounds[axis] * 2 ** refinement,
      detailId,
      'The fine lattice must align with and stay within the bed.',
    )
  }
}

type Settings = LayoutOptions &
  Readonly<{
    patches: number
    relief: number
    filter?: TerrainFilter
    detailStep: number
    detailCells: number
    detailSpace: string
    protectedRadius: number
  }>
const plans = new WeakMap<Document, Settings>()
/** Host and linked publications use the same limits. Inspect declared bounds once per document. */
export function terrainSettings(document: Document) {
  const known = plans.get(document)
  if (known) return known
  const found = document.features.find((item) => item.id === 'terrain')
  if (!found) return null
  const settings = Object.fromEntries(
    Object.entries(found.parameters).map(([key, { value }]) => [key, value]),
  ) as Settings
  for (const feature of document.features)
    for (const impl of feature.implementations)
      for (const m of impl.modules ?? []) {
        if (m.fills !== 'terrain.detail' && m.fills !== 'surface.deformation') continue
        const bound = m.fieldMeaning?.range
        // Existing, unprotected terrain may use a custom deformation provider or a raw shader.
        if (!settings.detailCells && (m.fills === 'surface.deformation' || !bound)) continue
        const limit = m.fills === 'terrain.detail' ? settings.relief : 0
        if (!bound || bound[0] < -limit || bound[1] > limit)
          fail(
            'groundWindow',
            ['features', feature.id, m.fills],
            m.fills === 'terrain.detail'
              ? 'Declared detail exceeds the reserved terrain relief.'
              : 'A non-zero deformation needs separate validation for each of its channels.',
          )
      }
  plans.set(document, settings)
  return settings
}

// Placement and the permitted relief belong to the current document. Only
// the measured bound belongs to the immutable raster shared by probe and draw.
const bounds = new WeakMap<Raster, number>()
function maxHeight(raster: Raster): number {
  const known = bounds.get(raster)
  if (known !== undefined) return known
  const { data } = raster
  let peak = 0
  for (let i = 0; i < data.length; i++) peak = Math.max(peak, Math.abs(data[i]))
  bounds.set(raster, peak)
  return peak
}
/** Check the two grids as one cut before any caster or geometry revision can advance. */
export function checkDetailRaster(base: Raster, detail: Raster, settings: Settings) {
  checkPlacement(base, detail, settings.detailCells, settings.detailStep, settings.refinement)
  check(
    (base.columns - 1) % settings.quads === 0 && (base.rows - 1) % settings.quads === 0,
    heightsId,
    'The bed must contain whole patches.',
  )
  check(
    base.channels === 1 && maxHeight(base) <= 20000,
    heightsId,
    'The bed must contain finite heights within the height range.',
  )
  check(
    detail.channels === 1 && maxHeight(detail) <= Math.fround(settings.relief),
    detailId,
    'One height channel is required and all offsets must fit relief.',
  )
}

/** If a moving ground is linked, the binding must own both rasters. A standalone fieldHost may
 * instead supply both. The check runs before the binding swaps its currently pinned bundle. */
export function groundPublication(
  document: Document,
  targets: ReadonlyMap<string, unknown>,
  ports: RenderPorts,
) {
  const settings = terrainSettings(document)
  if (!settings?.detailCells || (!targets.has(heightsId) && !targets.has(detailId))) return
  for (const id of [heightsId, detailId]) {
    const port = ports.inputs[id]
    check(
      targets.has(id) && port?.domain?.space.id === settings.detailSpace && port.port.range.unit === 'm',
      id,
      'Publish both ground grids in metres in the declared space.',
    )
  }
  return (grids: ReadonlyMap<string, Raster>) =>
    checkDetailRaster(grids.get(heightsId)!, grids.get(detailId)!, settings)
}

/** Derive a publishable pair of complete fields from a fixed bed and a world-aligned fine lattice.
 * Read the original fine field for contact. Publish bed and detail together at the same world tick. */
export function planGround({ base, fine, window, relief = 1 }: GroundInputs): Result<GroundCut> {
  return attempt(
    () => {
      checkWindow(window)
      check(
        Number.isFinite(relief) && relief > 0 && relief <= 1000,
        'relief',
        'A detail window needs positive relief, at most 1000 m.',
      )
      const coarse = grid(base, 'base', window)
      const { cells, stepM, centerXZ, revision } = window
      const fineGrid = grid(fine, 'fine', window)
      checkPlacement(coarse, fineGrid, cells, stepM, Math.round(Math.log2(coarse.spacing / stepM)))
      const originXZ = fineGrid.origin
      check(
        originXZ.every((o, i) => Math.abs(o + (cells * stepM) / 2 - centerXZ[i]) < stepM * 1e-6),
        'centerXZ',
        'The supplied fine field is from a different window.',
      )
      const xs = new Float64Array(fine.ir.values.length)
      const zs = new Float64Array(xs.length)
      for (let i = 0; i < xs.length; i++) {
        xs[i] = originXZ[0] + (i % fineGrid.columns) * stepM
        zs[i] = originXZ[1] + Math.floor(i / fineGrid.columns) * stepM
      }
      const coarseSamples = base.readMany(fine.ir.lattice.space, xs, zs)
      if (!coarseSamples.ok) throw new EngineFault(coarseSamples.error)
      const values = fine.ir.values.map((h, i) => h - coarseSamples.value.values[i])
      const detail = compileField({ ...fine.ir, values })
      const maxOffsetM = Math.max(Math.abs(detail.bounds.min), Math.abs(detail.bounds.max))
      check(maxOffsetM <= relief, 'relief', 'The difference from the bed exceeds relief.')
      return Object.freeze({ bed: base, detail, revision, originXZ, maxOffsetM })
    },
    'runtime',
    'render.groundWindow',
  )
}
