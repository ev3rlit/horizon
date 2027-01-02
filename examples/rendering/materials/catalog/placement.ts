import {
  bakeMaterial,
  createMaterialGraph,
  environmentMaterial,
  field,
  imageMaskField,
  layer,
  materialBindingSchema,
  surface,
  type MaterialGraphFile,
  type MaterialGrid,
  type Surface,
} from '@everlight/rendering/material'
import { functionPalette, functions } from '../../../../libraries/materials/recipes'
import { coatTable } from '../courtyard/coat-atlas'
import { finishOf } from '../courtyard/finishes'
import { coats, surfaces, type CoatId } from '../courtyard/surfaces'
import { parts, wear } from '../courtyard/wear'
import type { Application, Target } from '../courtyard/yard'
import { createPlacementHistory, type PlacementCheckpoint } from './placement-state'

export { createPlacementHistory, type PlacementCheckpoint, type PlacementEvent } from './placement-state'

type Local = Readonly<{ source: MaterialGraphFile; layers: readonly Application[] }>
type Selection = Readonly<{ revision: string; index: number; part: Target['part']; generation: number }>
type Placement = Local &
  Readonly<{
    selection: Selection
    binding: ReturnType<typeof materialBindingSchema.parse>
  }>
type Change = Partial<Local>
type Host = {
  assemblyRevision: () => string
  change?: (index: number, stack?: readonly Application[]) => void
}

function plan(source: MaterialGraphFile) {
  if (source.catalog?.extentM === null) throw Error('Catalog placement requires confirmed dimensions')
  if (source.catalog?.optics?.regions.some((region) => !region.material.extinction))
    throw Error('An optical region needs a paired geometry boundary')
  const graph = createMaterialGraph({ functions, palette: functionPalette, source })
  const current = graph.read()
  if (!current.valid || !current.plan)
    throw Error('Invalid placement graph ' + JSON.stringify(current.issues))
  // The courtyard casts shadows from opaque geometry. Its packed RGB + roughness
  // base has no coverage channel, so only the general renderer can draw cutouts.
  if (current.plan.steps.some((s) => s.op === 'cut'))
    throw Error('구멍이 있는 재료는 이 장면의 불투명 부품에 적용할 수 없습니다.')
  const binding = source.catalog
  const entry = current.calls.find(
    (call) =>
      binding &&
      (call.use === binding.use ||
        (binding.variant && call.use === binding.use.replace('@1', '.' + binding.variant + '@1'))),
  )
  return {
    surface: current.plan.surface,
    digest: current.digest,
    seed: entry?.options.seed ?? 7,
  }
}

function binding(selection: Selection, local: Local, { digest, seed }: ReturnType<typeof plan>) {
  const { revision, index, part } = selection
  const spec = parts[part]
  const key = String(index)
  // The courtyard uses one stamped chart per triangle group, not a ModelArtifact.
  // Its picker returns the group index. It is only stable for this assembly revision.
  return materialBindingSchema.parse({
    version: 1,
    document: 'courtyard',
    definition: 'yard',
    assemblyDigest: revision,
    sourceDigest: digest,
    rows: [
      {
        instance: part + '.' + key,
        part,
        role: spec.base,
        path: ['yard', part, key],
        owner: { kind: 'assembly' },
        finish: local.source.finish,
        coordinates: { kind: 'chart', chartId: spec.chart, basisDigest: revision, seed },
        optics: { kind: 'opaque' },
      },
    ],
  })
}

function checkStack(layers: readonly Application[]) {
  for (const { mask, top, amount, follow } of layers) {
    if (
      !Object.hasOwn(coats, top) ||
      !Number.isInteger(mask) ||
      !wear.planes[mask] ||
      !(amount >= 0 && amount <= 1) ||
      !(follow >= 0 && follow <= 1)
    )
      throw Error('Invalid local coating')
  }
}

/** Connect a yard picker to a private copy of the selected source and its ordered stains.
 * Host.change updates just the courtyard coat table. The paired surface and optical
 * contract for a replacement base are available from compilePlacement below. */
export function createYardMaterials(targets: readonly Target[], host: Host) {
  const revision = host.assemblyRevision()
  if (!revision || targets.some((t, i) => t.index !== i || !Object.hasOwn(parts, t.part)))
    throw Error('Invalid yard target table')
  const changes = new Map<number, Local>()
  const versions = new Map<number, number>()
  const history = new Map<number, (Local | undefined)[]>()
  const select = (hit: Target): Selection => {
    if (host.assemblyRevision() !== revision || targets[hit.index] !== hit)
      throw Error('Stale yard selection')
    return Object.freeze({
      revision,
      part: hit.part,
      index: hit.index,
      generation: versions.get(hit.index) ?? 0,
    })
  }
  const validate = (selection: Selection) => {
    const target = targets[selection.index]
    if (
      !target ||
      target.part !== selection.part ||
      selection.revision !== revision ||
      host.assemblyRevision() !== revision ||
      selection.generation !== (versions.get(selection.index) ?? 0)
    )
      throw Error('Stale yard selection')
    return target
  }
  function read(selection: Selection): Placement {
    const target = validate(selection)
    const base = finishOf(parts[target.part].base).source
    const current = changes.get(target.index) ?? { source: surfaces[base].source, layers: target.layers }
    return structuredClone({
      ...current,
      selection,
      binding: binding(selection, current, plan(current.source)),
    })
  }
  function publish(target: Target, next?: Local) {
    const index = target.index
    host.change?.(index, next && structuredClone(next.layers))
    if (next) changes.set(index, next)
    else changes.delete(index)
    versions.set(index, (versions.get(index) ?? 0) + 1)
    return select(target)
  }
  return {
    select,
    read,
    edit(selection: Selection, change: Change) {
      const target = validate(selection)
      const previous = changes.get(target.index)
      const current = previous ?? read(selection)
      const next = structuredClone({
        source: change.source ?? current.source,
        layers: change.layers ?? current.layers,
      })
      checkStack(next.layers)
      binding(selection, next, plan(next.source))
      const stack = history.get(target.index) ?? []
      const updated = publish(target, next)
      stack.push(previous)
      history.set(target.index, stack)
      return updated
    },
    undo(selection: Selection) {
      const target = validate(selection)
      const stack = history.get(target.index)
      if (!stack?.length) throw Error('No prior placement revision')
      const updated = publish(target, stack.at(-1))
      stack.pop()
      return updated
    },
    table() {
      return coatTable(targets, new Map([...changes].map(([key, row]) => [key, row.layers])))
    },
  }
}

export function placementKey(p: Placement) {
  return JSON.stringify([
    p.selection.revision,
    p.selection.part,
    p.selection.index,
    p.selection.generation,
    p.binding.sourceDigest,
    p.layers.map((l) => [l.mask, l.top, l.amount, l.follow]),
  ])
}

/** Resolve chart coverage on the existing public material graph. The compiled image
 * field filters a 96² authored mask to 64². It has top-left UVs, while yard stamps
 * run bottom-up. No vertex buffer or shared texture is replaced. */
export function compilePlacement(p: Placement, frozen?: PlacementCheckpoint) {
  const current = plan(p.source)
  const expected = binding(p.selection, p, current)
  if (JSON.stringify(materialBindingSchema.parse(p.binding)) !== JSON.stringify(expected))
    throw Error('Stale material binding')
  checkStack(p.layers)
  const state = frozen && createPlacementHistory(placementKey(p), frozen.climate, frozen).read()
  const masks = new Map<number, ReturnType<typeof imageMaskField>>()
  const tops = new Map<CoatId, Surface>()
  const layers = p.layers.map(({ mask, top, amount, follow }) => {
    if (!masks.has(mask)) {
      const size = wear.size
      const data = Float32Array.from(
        wear.planes[mask],
        (_, i) => wear.planes[mask][(size - 1 - Math.floor(i / size)) * size + (i % size)] / 255,
      )
      masks.set(mask, imageMaskField(size, size, data, { mapping: 'uv', edge: 'clamp' }))
    }
    if (!tops.has(top)) tops.set(top, plan(coats[top].source).surface)
    return layer(tops.get(top)!, field.multiply(amount, masks.get(mask)!), { follow })
  })
  const dry = surface.layers(current.surface, ...layers)
  let resolved = dry
  if (state) {
    const { columns, rows } = state.water.amount
    const damage = imageMaskField(columns, rows, state.damage, { mapping: 'uv' })
    const worn = surface.with(dry, { roughness: field.mix(surface.roughness(dry), 0.24, damage) })
    resolved = environmentMaterial(worn, state)
  }
  // The dynamic water field owns moisture. Suppress the yard recipe's instantaneous
  // rain response during the dry pass, or it would also wet the same footprint.
  const inputs = { ...state?.inputs, 'weather.rain': 0 }
  return {
    surface: resolved,
    inputs,
    optics: p.source.catalog?.optics,
    tick: state?.tick ?? 0,
    bake: (grid: Omit<MaterialGrid, 'inputs'>) => bakeMaterial(resolved, { ...grid, inputs }),
  }
}
