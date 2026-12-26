import type { EvaluatedModel } from './evaluate.js'
import { inspectTopology, solidVolume } from './topology.js'

/** JSON readouts shared by authoring tools. Counts refer to editable topology, before UV splitting. */
export function inspectModel({ parts, selections }: EvaluatedModel) {
  return {
    instances: parts.length,
    prototypes: new Set(parts.map((part) => part.solid)).size,
    parts: parts.map(({ id, solid, role }) => {
      const { vertices, edges, faces } = inspectTopology(solid)
      return {
        id,
        vertices: vertices.length,
        edges: edges.length,
        faces: faces.length,
        volume: solidVolume(solid),
        ...(role && { role }),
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
