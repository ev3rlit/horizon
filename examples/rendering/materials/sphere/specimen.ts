import { createMaterialGraph, materialSource } from '@everlight/rendering/material'
import { openCatalogEntry, catalogHost } from '../../../../libraries/materials/catalog/index'

export type Values = Record<string, number>
/** Open a catalog selection as an editable graph and frame a physical crop for the sphere preview. */
export function specimen(id: string, variant?: string) {
  return catalogSpecimen(openCatalogEntry(id, variant))
}

/** Reuse the same parameter binding and editing path for a closed catalog declaration. */
export function catalogSpecimen(original: ReturnType<typeof openCatalogEntry>) {
  const definition = original.definitions!.at(-1)!
  const graph = createMaterialGraph({ ...catalogHost, source: original })
  const initial = graph.read().calls[0].options
  const values: Values = {}
  for (const key of Object.keys(definition.inputs)) {
    if (typeof initial[key] === 'number') values[key] = initial[key]
  }
  const extent = original.catalog!.extentM
  const span = extent ? Math.min(...extent, Math.max(values.pitchM * 8, values.detailM * 4)) : 0
  let library: ReturnType<typeof materialSource> | undefined
  function edit(next: Values) {
    let changed = false
    for (const [input, value] of Object.entries(next)) {
      if (!Object.hasOwn(values, input)) throw Error('알 수 없는 입력 ' + input)
      if (!Number.isFinite(value)) throw Error('유한한 숫자를 입력하세요.')
      changed ||= value !== values[input]
    }
    if (!changed) return original
    // The provider created this closed, validated, single-call graph. Only its numeric
    // arguments vary. Reuse the compiled library and validate each new binding.
    const copy = structuredClone(original)
    const invocation = copy.source.program.compose.find((c) => c.use === 'finish@1')!.options
    const body = invocation.body as { compose: { options: Record<string, unknown> }[] }
    Object.assign(body.compose[0].options, next)
    library ??= materialSource({ functions: catalogHost.functions, definitions: original.definitions })
    const result = library.resolve(invocation)
    if (!result.ok) throw Error(result.error.message ?? result.error.code)
    return copy
  }
  return { original, definition, values, span, edit, plan: graph.read().plan }
}
