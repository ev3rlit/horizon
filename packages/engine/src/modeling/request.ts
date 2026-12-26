import { z } from 'zod'
import { checkTree, freeze, sameData } from '../declarations.js'
import { scopeSchema } from '../execution/schema.js'
import type { Scope } from '../execution/types.js'
import { id } from '../identifier.js'
import { attempt, type Result, type SourcePath } from '../result.js'
import type { ModelAssets } from './deform.js'
import { openModelSource, type EvaluatedModel } from './evaluate.js'
import {
  checked,
  fail,
  modelOptionPath,
  workshop,
  workshopV2,
  workshopV3,
  type ModelDefinitions,
  type ModelingPlan,
} from './source.js'

/** Resolve only a built-in workshop by its exact stored name. Unknown and project libraries
 * still fail source linking unless the caller explicitly supplies their definitions. */
export function modelWorkshop(source: unknown): ModelDefinitions {
  const name = source && typeof source === 'object' && 'library' in source ? source.library : undefined
  return name === workshopV3.name ? workshopV3 : name === workshopV2.name ? workshopV2 : workshop
}

const unit = z.enum(['m', 'rad', '1', 'data'])
const address = z.strictObject({
  document: id,
  revision: z.int().nonnegative(),
  call: id,
  field: z.string().min(1),
  value: z.json(),
})
export const modelRequestSchema = z.strictObject({
  scope: scopeSchema,
  edit: address,
  before: z.json(),
  unit,
  affects: z.array(z.string().min(1)),
  expectedFileRevision: z.string().min(1).optional(),
  contentId: z.string().min(1).optional(),
})
export type ModelRequest = z.infer<typeof modelRequestSchema>
export type ModelArgument = Readonly<{
  call: string
  field: string
  before: ModelRequest['before']
  path: SourcePath
  unit: ModelRequest['unit']
  affects: readonly string[]
  upstream?: string
}>

function units(field: string): ModelArgument['unit'] {
  switch (field) {
    case 'width':
    case 'height':
    case 'depth':
    case 'distance':
    case 'position':
    case 'sample':
    case 'center':
    case 'origin':
    case 'spacing':
    case 'radius':
    case 'delta':
    case 'iso':
      return 'm'
    case 'rotation':
      return 'rad'
    case 'minDot':
    case 'scale':
    case 'axis':
      return '1'
    default:
      return 'data'
  }
}

// Walk resolved calls in topological order. A solid edit preserves the placement ID,
// while an instance set has one materialized address per site path.
function influence({ plan, parts }: EvaluatedModel) {
  const ancestors = new Map<string, Set<number>>()
  const owners = new Map<string, string>()
  for (const { step, path } of plan.calls) {
    const o = step.options
    const deps: string[] = []
    if ('input' in o) deps.push(o.input)
    if ('faces' in o && 'from' in o.faces) deps.push(o.faces.from)
    if (step.use === 'shape.box@1') {
      const { width, height, depth } = step.options
      for (const length of [width, height, depth]) if (typeof length !== 'number') deps.push(length.from)
    }
    if ('left' in o && typeof o.left === 'string' && 'right' in o && typeof o.right === 'string')
      deps.push(o.left, o.right)
    const source = new Set([Number(path[2])])
    for (const dep of deps) for (const parent of ancestors.get(dep) ?? []) source.add(parent)
    ancestors.set(o.id, source)
    owners.set(
      o.id,
      'input' in o &&
        [
          'part.attribute@1',
          'faces.attribute@1',
          'edge.bevel@1',
          'face.inset@1',
          'face.extrude@1',
        ].includes(step.use)
        ? (owners.get(o.input) ?? o.id)
        : o.id,
    )
  }
  const outputs = new Map(plan.source.outputs.map((name) => [owners.get(name)!, name]))
  const affected = new Map<number, string[]>()
  for (const part of parts) {
    const name = part.placements ? JSON.parse(part.id)[0] : outputs.get(part.id)
    if (!name || !ancestors.has(name)) fail('selectionOwner', ['outputs'], { part: part.id })
    for (const index of ancestors.get(name)!) {
      const entries = affected.get(index) ?? []
      entries.push(part.id)
      affected.set(index, entries)
    }
  }
  return affected
}

/** Locate editable arguments for the whole source or one displayed part. Derived dimensions
 * point to their producer and cannot be overwritten by a literal. */
export function inspectModelArguments(model: EvaluatedModel, part?: string): readonly ModelArgument[] {
  const affected = influence(model)
  const items: ModelArgument[] = []
  model.plan.source.program.compose.forEach(({ options, use }, i) => {
    const affects = affected.get(i) ?? []
    if (part !== undefined && !affects.includes(part)) return
    for (const [field, before] of Object.entries(options)) {
      if (
        field === 'id' ||
        field === 'input' ||
        field === 'faces' ||
        (use === 'distance.combine@1' && (field === 'left' || field === 'right'))
      )
        continue
      const call = options.id
      const ref =
        before && typeof before === 'object' && 'from' in before && typeof before.from === 'string'
          ? before.from
          : undefined
      items.push({
        call,
        field,
        before,
        path: modelOptionPath(model.plan, call, field),
        affects,
        unit: units(field),
        ...(ref && { upstream: ref }),
      })
    }
  })
  return freeze(items)
}

/** Build a portable proposal from an inspected source field. The receiver rechecks the address,
 * definition, previous value and full affected set before committing anything. */
export function proposeModelEdit(
  plan: ModelingPlan,
  scope: Scope,
  argument: ModelArgument,
  value: ModelRequest['edit']['value'],
  expectedFileRevision?: string,
): ModelRequest {
  const { call, field, before, unit, affects } = argument
  return {
    scope: { ...scope },
    edit: { document: plan.source.id, revision: plan.revision, call, field, value },
    before,
    unit,
    affects: [...affects],
    contentId: plan.contentId,
    ...(expectedFileRevision !== undefined && { expectedFileRevision }),
  }
}

export type ModelChange = Readonly<{
  model: EvaluatedModel
  edits: readonly (ModelRequest & { path: SourcePath })[]
}>
/** Check an atomic batch against a single snapshot. No evaluation, source mutation or revision
 * advance is visible until all proposals and the resulting source have been validated. */
export function applyModelRequests(
  base: EvaluatedModel,
  owner: { scope: Scope; fileRevision?: string },
  input: unknown,
  definitions: ModelDefinitions = workshop,
  assets?: ModelAssets,
): Result<ModelChange> {
  return attempt(
    () => {
      checkTree(input)
      const requests = z
        .array(modelRequestSchema)
        .min(1)
        .max(1024)
        .parse(Array.isArray(input) ? input : [input])
      const { plan } = base
      if (plan.contentId !== definitions.contentId) fail('library', ['library'])
      const args = new Map(
        inspectModelArguments(base).map((arg) => [JSON.stringify([arg.call, arg.field]), arg]),
      )
      const source = structuredClone(plan.source)
      const edits = requests.map((request) => {
        const { scope, edit, before, unit, affects, expectedFileRevision, contentId } = request
        if (!sameData(scope, owner.scope)) fail('stale', ['scope'])
        if (edit.document !== plan.source.id || edit.revision !== plan.revision)
          fail('stale', ['revision'])
        if (expectedFileRevision !== owner.fileRevision) fail('stale', ['expectedFileRevision'])
        // A built-in workshop has a version-pinned content ID. Host libraries must state theirs.
        if (
          contentId !== plan.contentId &&
          (contentId !== undefined || definitions !== modelWorkshop(plan.source))
        )
          fail('library', ['contentId'])
        const key = JSON.stringify([edit.call, edit.field])
        const path = modelOptionPath(plan, edit.call, edit.field)
        const arg = args.get(key)
        if (!arg) fail('argument', path)
        args.delete(key)
        if (arg.upstream) fail('derived', path, { upstream: arg.upstream })
        if (!sameData(arg.before, before)) fail('before', path, { expected: before, actual: arg.before })
        if (unit !== arg.unit) fail('unit', path, { expected: arg.unit, actual: unit })
        if (!sameData(affects, arg.affects))
          fail('affects', path, { expected: [...arg.affects], actual: affects })
        const options = source.program.compose[Number(path[2])].options
        options[edit.field] = edit.value
        return { ...request, path }
      })
      const model = checked(openModelSource(source, definitions, plan.revision + 1, assets))
      return freeze({ model, edits })
    },
    'validation',
    'model.request',
  )
}
