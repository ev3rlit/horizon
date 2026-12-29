// Run the authoring edits through the same public graph and map packing as the
// sphere. Keep a single device for each page, and one preview session per graph.
import { catalogRevision } from '../../../../../examples/rendering/materials/catalog/index'
import { catalogSpecimen, specimen } from '../../../../../examples/rendering/materials/sphere/specimen'
import { bakeOnDevice } from '../../../../../examples/rendering/materials/sphere/device'
import { sphereSession } from '../../../../../examples/rendering/materials/sphere/bake'
import { span, size, compare, edits, strokes } from './axes.mjs'

const sha = async (bytes) =>
  Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (n) =>
    n.toString(16).padStart(2, '0'),
  ).join('')

// The final run always opens the installed ID. For a pre-installation
// check the caller can supply an already charged, content-checked graph.
globalThis.runEdits = async function (entry, device, draft) {
  const { id, key, revision } = entry
  const model = draft ? catalogSpecimen(draft) : specimen(id)
  const original = await sha(new TextEncoder().encode(JSON.stringify(model.original)))
  if (original !== key || catalogRevision !== revision) throw Error('Stale graph ' + id)
  const bounds = model.definition.inputs.normalDepthM
  const path = strokes(bounds.max)
  if (path[2].normalDepthM !== entry.depth) throw Error('Different test stroke ' + id)
  const session = sphereSession()
  const bakes = [],
    runs = []
  for (const state of path) {
    const source = model.edit({ ...model.values, ...state })
    const maps = await bakeOnDevice({ source, spanM: [span, span], size, device }, session)
    if (maps.backend !== device || maps.size !== size || maps.extentM.some((x) => x !== span)) {
      throw Error('Unexpected output ' + id)
    }
    const pixels = await Promise.all([maps.color, maps.normal, maps.orm, maps.height].map(sha))
    runs.push({ pixels, rangeM: maps.rangeM })
    bakes.push(maps)
  }
  return { entry, runs, differences: edits.map(({ a, b }) => compare(bakes[a], bakes[b])) }
}
