import { compileRigResult, type RigPlan } from '../animation/rig.js'
import { atRow } from '../animation/rigid.js'
import { rotateVector } from '../animation/two-bone.js'
import { checkTree, freeze, walkData } from '../declarations.js'
import { attempt, type Result } from '../result.js'
import { quantity } from '../units/index.js'
import { determinant, placed, type Affine } from './compile.js'
import { approved, displayTriangles, keyed, triangles } from './deform-sculpt.js'
import type { ModelAssets, ModelSkin, SkinBinding, VertexWeights } from './deform-types.js'
import { validateSolid } from './quality.js'
import type { XYZ } from './schema.js'
import type { Solid, SolidPart } from './solid.js'
import { checked, fail, located } from './source.js'
import { add, minus, times } from './topology.js'

export type ModelPoseInput = Readonly<{
  tick: number
  time: number
  drivers: Readonly<Record<string, Readonly<{ unit: 'm/s'; value: number; tick: number }>>>
}>
export type ModelBounds = Readonly<{ min: XYZ; max: XYZ }>
export type ModelPose = Readonly<{
  tick: number
  parts: readonly SolidPart[]
  bounds: Readonly<Record<string, ModelBounds>>
  deformedPrototypes: number
}>

function transform(m: Affine, [x, y, z]: XYZ): XYZ {
  return [
    m[0] * x + m[3] * y + m[6] * z + m[9],
    m[1] * x + m[4] * y + m[7] * z + m[10],
    m[2] * x + m[5] * y + m[8] * z + m[11],
  ]
}

function bindGeometry({ solid, matrix }: SolidPart): Solid {
  triangles(solid)
  if (placed({}).every((entry, index) => matrix[index] === entry)) return solid
  const det = determinant(matrix)
  if (!det || !Number.isFinite(det)) fail('transform', ['input'])
  // T moves into the rig space once. Reversing both arrays keeps the same UV on each corner.
  const faces =
    det > 0
      ? solid.faces
      : solid.faces.map((face) => ({
          ...face,
          vertices: face.vertices.toReversed(),
          uv: face.uv.toReversed(),
        }))
  return { ...solid, vertices: solid.vertices.map((v) => transform(matrix, v)), faces }
}

function bindRows(solid: Solid, weights: readonly VertexWeights[], plan: RigPlan) {
  const vertices = keyed(solid)
  const joints = new Map(plan.order.map((joint, i) => [joint, i]))
  const rows: Array<SkinBinding['rows'][number]> = new Array(vertices.size)
  // Validate plain data before reading any sibling. Defer only weight scalars so the
  // range check below can name both the vertex and joint, regardless of property order.
  walkData(weights, {
    prefix: ['rows'],
    numbers: 'schema',
    checked(value, path) {
      if (typeof value !== 'number' || Number.isFinite(value)) return
      if (path.length === 5 && path[2] === 'influences' && path[4] === 'weight') return
      located([...path], () => checkTree(value))
    },
  })
  for (const [i, row] of weights.entries()) {
    const key = JSON.stringify(row.vertex)
    const index = vertices.get(key)
    if (index === undefined) fail('missing', ['rows', i, 'vertex'], { key })
    if (rows[index]) fail('duplicateKey', ['rows', i, 'vertex'], { key })
    const seen = new Set<string>()
    const entries = row.influences
      .map(({ joint, weight }, k) => {
        const path = ['rows', i, 'influences', k]
        const j = joints.get(joint)
        if (j === undefined) fail('joint', [...path, 'joint'], { key, joint })
        if (seen.has(joint)) fail('duplicateJoint', [...path, 'joint'], { key, joint })
        seen.add(joint)
        if (!Number.isFinite(weight) || weight < 0 || weight > 1)
          fail('weight', [...path, 'weight'], { key, joint })
        const rest = plan.rest.joints[joint]
        const [x, y, z, w] = rest.rotation
        const point = rotateVector([-x, -y, -z, w], minus(solid.vertices[index], rest.position))
        return { index: j, weight, point }
      })
      .sort((a, b) => a.index - b.index)
    const sum = entries.reduce((s, v) => s + v.weight, 0)
    if (Math.abs(sum - 1) > 1e-6) fail('weightSum', ['rows', i, 'influences'], { key, sum })
    rows[index] = entries.filter((v) => v.weight > 0).map((v) => ({ ...v, weight: v.weight / sum }))
  }
  for (const [key, k] of vertices) if (!rows[k]) fail('missingWeight', ['rows'], { key })
  return rows
}

/** Attach host-approved weights by vertex key and bake the inverse rest transforms once. */
export function skinPart(original: SolidPart, options: ModelSkin, assets?: ModelAssets): SolidPart {
  if (original.deformation?.skin) fail('bound', ['input'])
  const rig = approved(assets?.rigs, options.rig, ['rig'])
  const weights = approved(assets?.weights, options.weights, ['weights'])
  const ref = original.deformation?.asset
  if (ref || weights.shape) {
    if (!ref || ref.asset !== weights.shape?.asset || ref.version !== weights.shape.version)
      fail('assetVersion', ['weights', 'shape'])
  }
  const plan = located(['rig'], () => checked(compileRigResult(rig.rig)))
  if (plan.rest.space.unit !== 'm') fail('unit', ['rig', 'space'])
  if (options.driver.clock !== 'tick') fail('clock', ['driver', 'clock'])
  if (!plan.driver || plan.driver.unit !== options.driver.unit) fail('unit', ['driver', 'unit'])
  const usage = original.deformation?.usage ?? 'solid'
  const bind = bindGeometry(original)
  validateSolid(bind, usage)
  displayTriangles(bind)
  const rows = located(['weights'], () => bindRows(bind, weights.rows, plan))
  const skin = { ...structuredClone(options), matrix: original.matrix, bind, plan, rows }
  return freeze({
    ...original,
    id: options.id,
    solid: bind,
    matrix: placed({}),
    deformation: { ...original.deformation, usage, skin },
  })
}

function poseSkin(skin: SkinBinding, sample: ModelPoseInput, usage: 'surface' | 'solid'): Solid {
  const { driver, plan } = skin
  if (!Object.hasOwn(sample.drivers, driver.id)) fail('missing', ['drivers', driver.id])
  const input = sample.drivers[driver.id]
  if (input.tick !== sample.tick) fail('stale', ['drivers', driver.id, 'tick'])
  if (input.unit !== driver.unit) fail('unit', ['drivers', driver.id, 'unit'])
  const pose = checked(
    plan.readInto(plan.createBuffer(), sample.time, quantity(input.unit, input.value)),
  )
  const joints = plan.order.map((_, i) => atRow(pose, i))
  const vertices = skin.rows.map((row) => {
    let point: XYZ = [0, 0, 0]
    for (const { index, weight, point: local } of row) {
      const { position, rotation } = joints[index]
      point = add(point, times(add(position, rotateVector(rotation, local)), weight))
    }
    return point
  })
  const solid = { ...skin.bind, vertices }
  validateSolid(solid, usage)
  displayTriangles(solid)
  return solid
}

function bounds({ solid, matrix }: SolidPart): ModelBounds {
  const min: [number, number, number] = [Infinity, Infinity, Infinity],
    max: [number, number, number] = [-Infinity, -Infinity, -Infinity]
  for (const p of solid.vertices) {
    const world = transform(matrix, p)
    for (let k = 0; k < 3; k++) {
      if (!Number.isFinite(world[k])) fail('transform', ['matrix'])
      min[k] = Math.min(min[k], world[k])
      max[k] = Math.max(max[k], world[k])
    }
  }
  return { min, max }
}

/** Evaluate each distinct skin once for a coherent tick, then apply outer placements to bounds.
 * Previous pose vertices never become inputs to the next frame. */
export function poseModel(parts: readonly SolidPart[], sample: ModelPoseInput): Result<ModelPose> {
  return attempt(
    () => {
      checkTree(sample)
      if (!Number.isSafeInteger(sample.tick) || sample.tick < 0) fail('tick', ['tick'])
      if (!Number.isFinite(sample.time) || sample.time < 0) fail('time', ['time'])
      const cache = new Map<SkinBinding, Solid>()
      const boxes = new Map<string, ModelBounds>()
      const outputs = parts.map((part, i) =>
        located(['parts', i], () => {
          if (boxes.has(part.id)) fail('duplicateId', ['id'])
          const skin = part.deformation?.skin
          let output = part
          if (skin) {
            let solid = cache.get(skin)
            if (!solid) {
              solid = poseSkin(skin, sample, part.deformation!.usage)
              cache.set(skin, solid)
            }
            output = { ...part, solid }
          }
          boxes.set(part.id, bounds(output))
          return output
        }),
      )
      return freeze({
        tick: sample.tick,
        parts: outputs,
        bounds: Object.fromEntries(boxes),
        deformedPrototypes: cache.size,
      })
    },
    'runtime',
    'model.pose',
  )
}
