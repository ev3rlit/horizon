import { fail, type FaultPath } from '../ir/fault'
import { shapeOf } from '../shader/layout'
import type { RenderPorts } from '../ir/semantics'
import type { RenderingSource } from '../ir/source'
import type { Id, Plan, Uniforms, ValueType } from '../ir/types'
import { modulesOf, rangeInput } from './facts'
import { select } from './select'

/** One place in the document that asks for an input. */
export type InputUse = Readonly<{
  id: Id
  path: FaultPath
  /** Who asks, in words: `the pass fog.march of volume.fog`. */
  by: string
  uniformType?: ValueType
  owner: Readonly<{
    feature?: Id
    pass?: Id
    module?: Id
    uniform?: string
    resource?: Id
    cycle?: Id
  }>
}>

/** Finds every place of a plan that needs an input, and who needs it there. */
export function inputUses(plan: Plan): readonly InputUse[] {
  const { passes, modules, cycles, resources } = select(plan.document, plan.capabilities)
  const found: InputUse[] = []
  const note = (use: InputUse) => found.push(use)
  const search = (value: unknown, path: FaultPath, by: string, owner: InputUse['owner']): void => {
    if (typeof value !== 'object' || value === null) return
    if ('kind' in value && value.kind === 'input' && 'id' in value)
      return void note({ id: value.id as Id, path, by, owner })
    for (const [key, item] of Object.entries(value))
      search(item, [...path, Array.isArray(value) ? Number(key) : key], by, owner)
  }
  const uniforms = (
    all: Uniforms | undefined,
    path: FaultPath,
    by: string,
    owner: InputUse['owner'],
  ) => {
    for (const [uniform, { value, type }] of Object.entries(all ?? {}))
      if (typeof value === 'object' && 'kind' in value && value.kind === 'input')
        note({
          id: value.id,
          path: [...path, 'uniforms', uniform, 'value'],
          by: `the uniform ${uniform} of ${by}`,
          owner: { ...owner, uniform },
          uniformType: type,
        })
  }
  for (const planned of plan.passes) {
    const { pass, feature } = planned
    const { path } = passes.get(pass.id)!
    const [by, owner] = [`the pass ${pass.id} of ${feature}`, { feature, pass: pass.id }]
    uniforms(pass.uniforms, path, by, owner)
    for (const field of ['when', 'draw', 'workgroups', 'viewport'] as const)
      if (field in pass) search(pass[field as keyof typeof pass], [...path, field], by, owner)
    for (const module of modulesOf(plan, planned)) {
      const place = modules.get(module.id)?.path ?? materialPath(plan, module.id)
      uniforms(module.uniforms, place, `the module ${module.id}, which ${by} uses,`, {
        ...owner,
        module: module.id,
      })
    }
    if (pass.type === 'raster' && pass.materials)
      for (const { material } of planned.programs)
        for (const what of ['first', 'count'] as const)
          if (material)
            note({
              id: rangeInput(pass.materials, material, what),
              path: [...path, 'materials'],
              by,
              owner,
            })
  }
  for (const { id, update } of plan.cycles)
    if (update.kind === 'onChange')
      update.inputs.forEach((input, i) =>
        note({
          id: input,
          path: [...cycles.get(id)!.path, 'update', 'inputs', i],
          by: `the cycle ${id}`,
          owner: { cycle: id },
        }),
      )
  for (const { resource, feature } of plan.resources)
    if (resource.kind === 'buffer')
      search(
        resource.count,
        [...resources.get(resource.id)!.path, 'count'],
        `the buffer ${resource.id} of ${feature}`,
        { feature, resource: resource.id },
      )
  return found
}
const materialPath = ({ document }: Plan, module: Id): FaultPath => {
  const material = document.materials.findIndex((item) => item.modules.some(({ id }) => id === module))
  const place = document.materials[material].modules.findIndex(({ id }) => id === module)
  return ['materials', material, 'modules', place]
}

/** Checks registered input widths against the actual consumers of the selected graph, including cached plans. */
export function checkInputUses(plan: Plan, bindings: RenderingSource['bindings'], ports: RenderPorts) {
  const edges = new Map(bindings.map((edge, index) => [edge.target, { edge, index }]))
  for (const use of inputUses(plan)) {
    const binding = edges.get(use.id)
    if (!binding) continue
    const { edge, index } = binding
    const { owner } = use
    const consumer = ports.inputs[edge.target]
    const context = {
      source: edge.source,
      target: edge.target,
      consumer: use.path,
      feature: owner.feature,
    }
    const path = ['bindings', index, 'target']
    if (edge.kind !== 'input') fail('inputKind', path, 'A raster cannot supply a numeric input', context)
    if (!use.uniformType) continue
    const { rows, columns } = shapeOf(use.uniformType)
    if (rows * columns !== consumer.components.length)
      fail('width', path, 'The port and shader expect different component counts', {
        ...context,
        expected: rows * columns,
        actual: consumer.components.length,
      })
    const lever = plan.levers.find(
      ({ controls }) =>
        controls.kind === 'uniform' && controls.pass === owner.pass && controls.name === owner.uniform,
    )
    if (lever)
      fail('inputConflict', path, 'A bound uniform cannot also be controlled by a quality lever', {
        ...context,
        lever: lever.id,
      })
  }
}
