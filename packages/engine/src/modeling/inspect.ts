import type { EvaluatedModel } from './evaluate.js'
import type { Solid } from './solid.js'
import { inspectTopology, solidVolume } from './topology.js'

/** JSON readouts shared by authoring tools. Counts refer to editable topology, before UV splitting. */
function describe(solid: Solid) {
  const { vertices, edges, faces } = inspectTopology(solid)
  const faceAttributes = faces.flatMap(({ key, role, material }) =>
    role === undefined && material === undefined
      ? []
      : [{ key, ...(role && { role }), ...(material && { material }) }],
  )
  return {
    vertices: vertices.length,
    edges: edges.length,
    faces: faces.length,
    volume: solidVolume(solid),
    ...(faceAttributes.length && { faceAttributes }),
  }
}

/** Read editable topology, placements, face attributes and named selections before UV splitting. */
export function inspectModel({ parts, selections }: EvaluatedModel) {
  const shared = new Map<Solid, ReturnType<typeof describe>>()
  return {
    instances: parts.length,
    prototypes: new Set(parts.map((part) => part.solid)).size,
    parts: parts.map(({ id, solid, role, placements, deformation }) => {
      if (!shared.has(solid)) shared.set(solid, describe(solid))
      return {
        id,
        ...shared.get(solid)!,
        ...(deformation?.usage === 'surface' && { volume: null }),
        ...(role && { role }),
        ...(placements && { placements: placements.map((site) => [...site]) }),
      }
    }),
    selections: selections.map(({ call, output, selection }) => ({
      call,
      output,
      part: selection.owner.id,
      count: selection.faces.length,
      area: selection.area,
    })),
  }
}
