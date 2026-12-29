import { createYardMaterials } from '../../../../examples/rendering/materials/catalog/placement'
import type { Target, Application } from '../../../../examples/rendering/materials/courtyard/yard'
import type { Pixels, Yard } from '../../../../examples/rendering/materials/courtyard/render'
import { z } from 'zod'
import { catalogHost } from '../../../../examples/rendering/materials/catalog'
import {
  packMaterialGraph,
  restoreMaterialGraph,
  type MaterialGraphFile,
  type MaterialBundle,
} from '@everlight/rendering/material'

export type SurfaceAssignment = {
  source: MaterialGraphFile
  index: number
  inputs: Readonly<Record<string, number>>
  pixels: Pixels
  part: Target['part']
  revision: string
  extentM: readonly [number, number]
}
export type SurfaceAssignments = Map<number, SurfaceAssignment>
type Host = Pick<Yard, 'targets' | 'place' | 'assemblyRevision'>

/** Keep the base source and the stacked wear independent. Publish only after all
 * three texture planes arrive for the exact target in this renderer instance. */
export function prepareSurface(
  yard: Host,
  saved: SurfaceAssignments,
  target: Target,
  source: MaterialGraphFile,
  inputs: Readonly<Record<string, number>>,
  layers: readonly Application[],
) {
  const extentM = source.catalog?.extentM
  if (!extentM) throw Error('확인된 실물 치수가 있는 재료를 선택하세요.')
  const placements = createYardMaterials(yard.targets, { assemblyRevision: () => yard.assemblyRevision })
  const selection = placements.select(target)
  const edited = placements.edit(selection, { source, layers })
  const { binding } = placements.read(edited)
  const previous = saved.get(target.index)
  const draft = structuredClone({
    source,
    inputs,
    index: target.index,
    part: target.part,
    revision: selection.revision,
    extentM,
  })
  return {
    request: {
      source: draft.source,
      inputs: draft.inputs,
      digest: binding.sourceDigest,
      placement: true,
    },
    commit(pixels: Pixels, digest: string) {
      if (
        digest !== binding.sourceDigest ||
        yard.assemblyRevision !== selection.revision ||
        yard.targets[selection.index] !== target ||
        saved.get(selection.index) !== previous
      )
        throw Error('부품 또는 재료 판이 변경되었습니다. 다시 선택하세요.')
      yard.place(target, pixels, draft.extentM)
      saved.set(target.index, { ...draft, pixels })
    },
  }
}

/** Reattach a visit's local surfaces only to the same assembly and stamp IDs. */
export function replaySurfaces(yard: Host, saved: SurfaceAssignments) {
  for (const [index, s] of saved)
    if (yard.assemblyRevision !== s.revision || yard.targets[index]?.part !== s.part)
      throw Error('기하가 변경된 부품은 재질을 다시 선택해야 합니다.')
  for (const [index, s] of saved) yard.place(yard.targets[index], s.pixels, s.extentM)
}

const archive = z.strictObject({
  kind: z.literal('courtyard.placement'),
  version: z.literal(1),
  index: z.number().int().nonnegative(),
  part: z.string(),
  assembly: z.string().min(1),
  inputs: z.record(z.string(), z.number().finite()),
  bundle: z.custom<MaterialBundle>(
    (b) => !!b && typeof b === 'object' && 'kind' in b && b.kind === 'material.bundle',
  ),
  layers: z.array(
    z.strictObject({
      top: z.string(),
      mask: z.number().int().nonnegative(),
      amount: z.number().min(0).max(1),
      follow: z.number().min(0).max(1),
    }),
  ),
})

/** Files retain declarations and ordered instance coats. GPU pages are regenerated. */
export function saveSurface(s: SurfaceAssignment, layers: readonly Application[]) {
  return archive.parse({
    kind: 'courtyard.placement',
    version: 1,
    index: s.index,
    part: s.part,
    assembly: s.revision,
    inputs: s.inputs,
    bundle: packMaterialGraph(s.source, catalogHost),
    layers,
  })
}

export function openSurface(yard: Host, saved: SurfaceAssignments, target: Target, data: unknown) {
  const file = archive.parse(data)
  if (
    file.assembly !== yard.assemblyRevision ||
    file.index !== target.index ||
    file.part !== target.part
  )
    throw Error('이 파일을 저장한 부품과 같은 위치를 선택하세요.')
  const source = restoreMaterialGraph(file.bundle, catalogHost, file.bundle.digest).save()
  // prepareSurface invokes the same host's coat ID and mask validation as direct edits.
  const layers = file.layers as Application[]
  return { ...prepareSurface(yard, saved, target, source, file.inputs, layers), layers }
}
