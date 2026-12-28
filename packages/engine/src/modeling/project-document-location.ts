import { freeze } from '../declarations.js'
import type { SourceSpan } from '../diagnostics.js'
import type { SourcePath } from '../result.js'
import { projectOrigin } from './project-output.js'
import type { ProjectEvaluation } from './project-plan.js'
import type { ProjectSource } from './project-source.js'
import { checked, fail } from './source.js'

export type ProjectLocation = Readonly<{
  group: SourceSpan
  call: SourceSpan
  definition?: SourceSpan
  output?: SourceSpan
}>

/** A value lives at the project root even when the control definition belongs to a module. */
export function controlSpan(source: ProjectSource, field: string) {
  const input = source.root.inputs[field]
  if ('use' in input) {
    const [alias, name] = input.use.split('.')
    return checked(source.span(source.resolve(source.entry, alias), ['controls', name]))
  }
  return checked(source.span(source.entry, ['inputs', field]))
}

/** Follow stable group IDs and a triangle range back to its lexical module. Never infer
 * a module from a generated display name or a label visible to the user. */
export function locateProjectOutput(
  source: ProjectSource,
  model: ProjectEvaluation,
  id: string,
  triangle?: number,
): ProjectLocation {
  const route = model.addresses.get(id)
  if (!route) fail('selectionOwner', ['instance'])
  const { entry } = source
  let path: SourcePath = []
  let groups = source.root.groups
  const groupPath: string[] = JSON.parse(route[0])
  for (const name of groupPath) {
    const index = groups.findIndex((g) => g.id === name)
    if (index < 0) fail('selectionOwner', ['groups', name])
    path = [...path, 'groups', index]
    const node = groups[index].prototype
    if (!node || typeof node !== 'object' || Array.isArray(node)) fail('selectionOwner', path)
    const prototype = [...path, 'prototype']
    if ('groups' in node) {
      groups = node.groups as typeof groups
      path = prototype
      continue
    }
    const group = checked(source.span(entry, path))
    const call = checked(
      source.span(entry, typeof node.call === 'string' ? [...prototype, 'call'] : prototype),
    )
    let definition: SourceSpan | undefined, output: SourceSpan | undefined
    if (typeof node.call === 'string') {
      const [alias, key] = node.call.split('.')
      definition = checked(source.span(source.resolve(entry, alias), ['functions', key]))
    }
    if (triangle !== undefined) {
      const mesh = model.artifact.instances.find((i) => i.id === id)?.mesh
      if (!mesh || !Number.isSafeInteger(triangle) || !mesh.faces[triangle])
        fail('missing', ['triangle'])
      const location = projectOrigin(mesh, triangle)
      if (location) output = checked(source.span(location.file, location.path))
    }
    return freeze({ group, call, ...(definition && { definition }), ...(output && { output }) })
  }
  return fail('selectionOwner', ['instance'])
}
