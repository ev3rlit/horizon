import * as volume from './volume.js'
import * as deform from './deform.js'
import { checkTree, freeze } from '../declarations.js'
import { execute } from '../operation/index.js'
import { attempt, type Result } from '../result.js'
import { checkWithin } from '../units/range.js'
import { measureResult } from '../units/index.js'
import { compileModel, instancesFrom, multiply, placed, type ModelPlan } from './compile.js'
import { placePart, repeatParts } from './instance-set.js'
import { box, model, type XYZ } from './schema.js'
import { boxBoolean } from './boolean.js'
import { bevelBox, insetFace, extrudeFace } from './edits.js'
import { selectModelFaces, selectedFace, type FaceSelection } from './selection.js'
import type { ElementKey, Solid, SolidPart, SolidFace } from './solid.js'
import {
  checked,
  compileModelSource,
  fail,
  located,
  modelOptionPath,
  workshop,
  type ModelDefinitions,
  type ModelingPlan,
} from './source.js'
import { boxSolid, faceArea } from './topology.js'
import { validateSolid } from './quality.js'

export type EvaluatedModel = Readonly<{
  plan: ModelingPlan
  parts: readonly SolidPart[]
  selections: readonly Readonly<{ call: string; output: string; selection: FaceSelection }>[]
  values: Readonly<Record<string, number>>
  volumeReports?: readonly volume.VolumeReport[]
}>

function basePart(id: string, size: XYZ, plan: ModelPlan): SolidPart {
  const { matrix, color } = plan.instances[0]
  let solid: Solid | undefined
  return Object.freeze({
    id,
    matrix,
    color,
    get solid() {
      if (!solid) {
        const shape = boxSolid(id, size)
        validateSolid(shape)
        solid = shape
      }
      return solid
    },
  })
}

function pinnedFaces(owner: SolidPart, keys: readonly ElementKey[]) {
  const byKey = new Map(owner.solid.faces.map((face) => [JSON.stringify(face.key), face]))
  const seen = new Set<string>()
  return keys.map((key, i) => {
    const token = JSON.stringify(key)
    if (seen.has(token)) fail('duplicateKey', ['faces', 'keys', i])
    seen.add(token)
    return byKey.get(token) ?? fail('missing', ['faces', 'keys', i])
  })
}

/** Evaluate a pinned plan with independent Operation sessions. Box placements share their
 * local topology and build it only when queried or materialized. */
export function evaluateModel(plan: ModelingPlan, assets?: deform.ModelAssets): Result<EvaluatedModel> {
  return attempt(
    () => {
      const parts = new Map<string, SolidPart>()
      const groups = new Map<string, readonly SolidPart[]>()
      const roots = new Set(plan.source.outputs)
      let remaining = plan.maxInstances ?? Infinity
      // Reserve ordinary outputs before expanding any repeated root.
      if (plan.maxInstances !== undefined) {
        for (const { step } of plan.calls) {
          if (step.use !== 'part.instances@1' && roots.has(step.options.id)) remaining--
        }
        if (remaining < 0) fail('limit', ['outputs'])
      }
      const models = new Map<string, ModelPlan>()
      const values = new Map<string, number>()
      const selections: EvaluatedModel['selections'][number][] = []
      const roles = plan.definitionVersion !== undefined
      const fields = new Map<string, volume.DistanceField>()
      const grids = new Map<string, volume.SampledVolume>()
      const volumeReports: volume.VolumeReport[] = []
      function selected(owner: SolidPart, ref: { from: string; output: string }) {
        const entry = selections.find((s) => s.call === ref.from && s.output === ref.output)
        if (!entry) fail('output', ['faces', 'output'])
        if (entry.selection.owner !== owner) fail('selectionOwner', ['faces', 'from'])
        return entry.selection
      }
      function publish(call: string, owner: SolidPart, output: string, faces: readonly SolidFace[]) {
        const area = faces.reduce((sum, item) => sum + faceArea(owner.solid, item), 0)
        selections.push({ call, output, selection: { owner, faces, area } })
      }
      function length(value: number | { from: string }) {
        return typeof value === 'number' ? value : values.get(value.from)!
      }
      for (const { step, path, calculation } of plan.calls)
        located(path, () => {
          const { id } = step.options
          switch (step.use) {
            case 'distance.sphere@1':
              fields.set(id, volume.distanceSphere(step.options))
              return
            case 'distance.combine@1':
              fields.set(
                id,
                volume.combineDistance(
                  step.options,
                  fields.get(step.options.left)!,
                  fields.get(step.options.right)!,
                ),
              )
              return
            case 'volume.sample@1':
              grids.set(id, volume.sampleVolume(step.options, fields.get(step.options.input)!))
              return
            case 'volume.surface@1': {
              const surface = volume.extractVolumeSurface(step.options, grids.get(step.options.input)!)
              parts.set(id, surface.part)
              volumeReports.push(surface.report)
              return
            }
            case 'part.asset@1':
              parts.set(id, deform.assetPart(step.options, assets))
              return
            case 'part.sculpt@1':
              parts.set(id, deform.sculptPart(parts.get(step.options.input)!, step.options))
              return
            case 'part.skin@1':
              parts.set(id, deform.skinPart(parts.get(step.options.input)!, step.options, assets))
              return
            case 'length.port@1': {
              const { sample, source } = step.options
              checkWithin(sample, source.range, ['sample'])
              if (sample <= 0) fail('size', ['sample'])
              values.set(id, sample)
              return
            }
            case 'length.operation@1': {
              const entries = Object.entries(step.options.bindings).map(([name, value]) => {
                if (typeof value === 'number') return [name, value]
                const q = located(['bindings', name], () => checked(measureResult(value)))
                if (q.unit !== 'm') fail('unit', ['bindings', name])
                return [name, q.value]
              })
              const value = located(['operation'], () =>
                checked(
                  execute(calculation!, { inputs: Object.fromEntries(entries), seed: plan.source.seed }),
                ),
              )
              if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0)
                fail('size', ['operation'])
              values.set(id, value)
              return
            }
            case 'solid.boxBoolean@1': {
              const { operation, left, right } = step.options
              const solid = boxBoolean(id, operation, left, right)
              parts.set(id, freeze({ id, solid, matrix: placed({}), color: '#ffffff' }))
              return
            }
            case 'shape.box@1': {
              const { width, height, depth } = step.options
              const size: XYZ = [length(width), length(height), length(depth)]
              const primitive = compileModel(model(box(size)))
              models.set(id, primitive)
              parts.set(id, basePart(id, size, primitive))
              return
            }
            case 'part.place@1': {
              const { input } = step.options
              const original = parts.get(input)!
              // Use the standard placement path even when placing an already edited part.
              const base = models.get(input)
              const matrix = base
                ? instancesFrom(base, [step.options]).instances[0].matrix
                : multiply(placed(step.options), original.matrix)
              parts.set(id, placePart(id, original, matrix))
              return
            }
            case 'part.instances@1': {
              const { input, bindings } = step.options
              const output = located(['operation'], () => {
                const raw = checked(execute(calculation!, { inputs: bindings, seed: plan.source.seed }))
                const children = groups.get(input) ?? [parts.get(input)!]
                return repeatParts(
                  id,
                  raw,
                  children,
                  models.get(input),
                  plan.maxInstances!,
                  roots.has(id) ? remaining : plan.maxInstances!,
                )
              })
              groups.set(id, output)
              if (roots.has(id)) remaining -= output.length
              return
            }
            case 'part.attribute@1': {
              const original = parts.get(step.options.input)!
              parts.set(id, freeze({ ...original, role: step.options.value }))
              return
            }
            case 'faces.attribute@1': {
              const { input, faces, name, value } = step.options
              const original = parts.get(input)!
              const list =
                'keys' in faces ? pinnedFaces(original, faces.keys) : selected(original, faces).faces
              if (!list.length) fail('missing', ['faces'])
              const changes = new Map(list.map((face) => [face, { ...face, [name]: value }]))
              const solid = {
                ...original.solid,
                faces: original.solid.faces.map((face) => changes.get(face) ?? face),
              }
              const owner = freeze({ ...original, solid })
              parts.set(id, owner)
              publish(id, owner, 'faces', Array.from(changes.values()))
              return
            }
            case 'edge.bevel@1': {
              const original = parts.get(step.options.input)!
              parts.set(
                id,
                freeze({
                  ...original,
                  solid: bevelBox(
                    original.solid,
                    id,
                    step.options.distance,
                    roles ? 'bevel' : undefined,
                  ),
                }),
              )
              return
            }
            case 'face.inset@1':
            case 'face.extrude@1': {
              const { input, faces, distance } = step.options
              const original = parts.get(input)!
              const face = checked(selectedFace(original, selected(original, faces)))
              if (step.use === 'face.inset@1') {
                const { solid, inner, rim } = insetFace(
                  original.solid,
                  face,
                  id,
                  distance,
                  roles ? 'rim' : undefined,
                )
                const owner = freeze({ ...original, solid })
                parts.set(id, owner)
                publish(id, owner, 'inner', [inner])
                publish(id, owner, 'rim', rim)
              } else {
                const { solid, cap, sides } = extrudeFace(
                  original.solid,
                  face,
                  id,
                  distance,
                  roles ? 'wall' : undefined,
                )
                const owner = freeze({ ...original, solid })
                parts.set(id, owner)
                publish(id, owner, 'cap', [cap])
                publish(id, owner, 'sides', sides)
              }
              return
            }
            case 'faces.facing@1': {
              const selection = checked(selectModelFaces(parts.get(step.options.input)!, step.options))
              selections.push({ call: id, output: 'faces', selection })
              return
            }
          }
        })
      const seen = new Set<string>()
      const outputs = plan.source.outputs.flatMap((name, i) => {
        const batch = groups.get(name)
        if (batch) return batch
        const part = parts.get(name)!
        if (seen.has(part.id)) fail('duplicatePlacement', ['outputs', i])
        seen.add(part.id)
        return [part]
      })
      return freeze({
        plan,
        parts: outputs,
        selections,
        values: Object.fromEntries(values),
        ...(volumeReports.length && { volumeReports }),
      })
    },
    'runtime',
    'model.evaluate',
  )
}

/** Compile and evaluate one stored document with the caller's approved definitions. */
export function openModelSource(
  input: unknown,
  definitions: ModelDefinitions = workshop,
  revision = 0,
  assets?: deform.ModelAssets,
): Result<EvaluatedModel> {
  const result = compileModelSource(input, definitions, revision)
  return result.ok ? evaluateModel(result.value, assets) : result
}

export type ModelEdit = Readonly<{
  document: string
  revision: number
  call: string
  field: string
  value: unknown
}>
/** Return a new evaluated revision only if the addressed edit is valid. Keep the previous
 * value to undo; derived dimensions are edited through their upstream bindings. */
export function editModelSource(
  current: EvaluatedModel,
  edit: ModelEdit,
  definitions: ModelDefinitions = workshop,
  assets?: deform.ModelAssets,
): Result<EvaluatedModel> {
  return attempt(() => {
    checkTree(edit)
    const { plan } = current
    if (edit.document !== plan.source.id || edit.revision !== plan.revision) fail('stale', ['revision'])
    if (plan.contentId !== definitions.contentId) fail('library', ['library'])
    const path = modelOptionPath(plan, edit.call, edit.field)
    const next = structuredClone(plan.source)
    const options = next.program.compose[path[2] as number].options
    if (edit.field === 'id' || !Object.hasOwn(options, edit.field)) fail('argument', path)
    const old = options[edit.field]
    if (old && typeof old === 'object' && 'from' in old && typeof edit.value === 'number')
      fail('derived', path)
    Object.assign(options, { [edit.field]: edit.value })
    return checked(openModelSource(next, definitions, plan.revision + 1, assets))
  })
}
