import type { ArtifactInstance, ModelArtifact } from '../../../packages/engine/src/modeling'
import { Press, type Layers, type V } from './forming'
import { type Key, type Layout, type Values, layout, defaults } from './parameters'
import { documentSession } from './source'

type Dim = Exclude<keyof Layout, 'axles'>
const upstream: Record<Exclude<Dim, Key>, readonly Key[]> = {
  cowl: ['hoodLength'],
  cabEnd: ['hoodLength', 'cabLength'],
  start: ['hoodLength', 'cabLength'],
  end: ['hoodLength', 'cabLength', 'bedLength'],
  rear: ['hoodLength', 'cabLength', 'bedLength'],
  sill: ['clearance'],
  belt: ['clearance', 'bodyHeight'],
  rail: ['clearance', 'bodyHeight', 'shoulder'],
  half: ['bodyWidth'],
  radius: ['tire'],
  track: ['bodyWidth', 'tread', 'flare'],
  floor: ['clearance', 'bodyHeight', 'bedDepth', 'shoulder'],
  roof: ['clearance', 'bodyHeight', 'roofRise'],
  hood: ['clearance', 'hoodHeight'],
  opening: ['tire', 'archGap'],
  rimRadius: ['rim'],
  tail: ['hoodLength', 'cabLength', 'bedLength'],
  wheelbase: ['hoodLength', 'cabLength', 'bedLength'],
  length: ['hoodLength', 'cabLength', 'bedLength'],
}
type Site = { id: string; at: V; side: number; depends?: readonly Dim[] }
type Sites = { depends: readonly Dim[]; place: (d: Layout) => Site[] }
export const single: Sites = { depends: [], place: () => [{ id: '', at: [0, 0, 0], side: 1 }] }
export const pair: Sites = {
  depends: [],
  place: () => [1, -1].map((side) => ({ id: side === 1 ? 'R' : 'L', at: [0, 0, 0], side })),
}
export const aft: Sites = { depends: ['tail'], place: (d) => [{ id: '', at: [0, 0, d.tail], side: 1 }] }
export const axleSites: Sites = {
  depends: ['rear', 'radius', 'track'],
  place: (d) =>
    d.axles.flatMap(({ station, track, radius }, i) =>
      [1, -1].map((side): Site => ({
        id: (i ? 'Rear' : 'Front') + (side === 1 ? 'R' : 'L'),
        depends: i ? undefined : ['radius', 'track'],
        at: [side * track, radius, station],
        side,
      })),
    ),
}
export type Section = {
  id: string
  title: string
  uses: readonly Dim[]
  sites: Sites
  inputs: Key[]
  build: (press: Press, d: Layout) => void
}
function drivers(dims: readonly Dim[]) {
  return [
    ...new Set(dims.flatMap((k) => (k in upstream ? upstream[k as keyof typeof upstream] : [k as Key]))),
  ]
}
export function section<const K extends Dim>(
  id: string,
  title: string,
  uses: readonly K[],
  sites: Sites,
  build: (press: Press, d: Pick<Layout, K>) => void,
): Section {
  return { id, title, uses, sites, build, inputs: drivers([...uses, ...sites.depends]) }
}
export type Binding = Pick<Section, 'id' | 'title' | 'inputs'>
const floor: Binding = {
  id: 'deck',
  title: '적재함 바닥',
  inputs: drivers(['bodyWidth', 'tread', 'floor', 'start', 'end']),
}
export type Pickup = {
  dimensions: Layout
  artifact: ModelArtifact
  parts: Map<string, Binding>
  rebuilt: string[]
  preview: boolean
}

// A plan and its last geometry belong to one editing session. Position-only edits
// keep even the triangle and vertex address tables alive. No global cache of past shapes.
export function assemble(sections: readonly Section[], initial: Values = defaults) {
  const session = documentSession(initial)
  // Retain only the current full and interactive tessellations. A release
  // after the same input still materializes every changed detailed section.
  const level = (): { last?: Layout; cache: Map<Section, Layers> } => ({ cache: new Map() })
  const detail = level(),
    draft = level()
  function evaluate(next: Values, preview = false): Pickup {
    const lod = preview ? draft : detail
    const { last, cache } = lod
    const { deck, model, p } = session.update(next)
    const dimensions = layout(p)
    const rebuilt: string[] = []
    const parts = new Map<string, Binding>([['deck', floor]])
    const instances: ArtifactInstance[] = [{ ...deck, id: 'deck', part: 'deck', material: 'liner' }]
    for (const part of sections) {
      const { id, uses, sites, build } = part
      let layers = cache.get(part)
      if (!layers || !last || uses.some((k) => dimensions[k] !== last![k])) {
        const batch = new Press(preview)
        build(batch, dimensions)
        layers = batch.bake(id, layers)
        cache.set(part, layers)
        rebuilt.push(id)
      }
      for (const {
        id: site,
        depends,
        at: [x, y, z],
        side,
      } of sites.place(dimensions)) {
        // The rear pair follows wheelbase edits while the front pair stays on its fixed datum.
        const binding = depends
          ? { id, title: part.title, inputs: drivers([...uses, ...depends]) }
          : part
        for (const [material, mesh] of layers) {
          const name = mesh.id + site
          if (parts.has(name)) throw Error('Duplicate part ' + name)
          parts.set(name, binding)
          instances.push({
            id: name,
            part: name,
            mesh,
            material,
            tint: [1, 1, 1, 1],
            matrix: [side, 0, 0, 0, 1, 0, 0, 0, 1, x / 1000, y / 1000, z / 1000],
          })
        }
      }
    }
    lod.last = dimensions
    const artifact: ModelArtifact = {
      instances,
      meshes: [...new Set(instances.map((i) => i.mesh))],
      losses: [],
      revision: model.plan.revision,
    }
    return { dimensions, artifact, parts, rebuilt, preview }
  }
  return {
    ...session,
    evaluate,
    dispose: () => {
      draft.cache.clear()
      detail.cache.clear()
      session.doc.dispose()
    },
  }
}
