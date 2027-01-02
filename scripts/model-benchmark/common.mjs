import { materialPrimitives, restoreMaterialGraph } from '@everlight/rendering/material'
export function unpack(doc, extent = 3) {
  const { bundle, render } = doc
  const host = { functions: materialPrimitives, environment: { 'room@1': '1', 'finish@1': '1' } }
  const state = restoreMaterialGraph(bundle, host, bundle.digest).read()
  if (!state.valid || !state.plan || state.digest !== state.lastGoodDigest) throw Error('invalid plan')
  if (
    bundle.graph.source.bindings?.length ||
    state.plan.steps.some((s) => s.reads.length || s.op === 'imageMask') ||
    JSON.stringify(bundle.graph).includes('imageMask@')
  )
    throw Error('external or embedded raster data')
  if (render.extentM?.length !== 2 || !render.extentM.every((x) => x === extent))
    throw Error('extent does not match the benchmark')
  const seeds = state.plan.steps
    .filter((n) => n.op === 'fractal' || n.op === 'cells')
    .map((n) => n.literals.at(-1))
  const base = seeds.length && Math.max(...seeds) <= 999998 ? Math.min(...seeds) : null
  return { surface: state.plan.surface, steps: state.plan.steps.length, base }
}
export const grid = (n, extent = 3) => ({ width: n, height: n, extentM: [extent, extent], samples: 1 })
