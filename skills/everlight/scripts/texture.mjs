// A cross-material exercise. Keep the relief and change the finish on one mask.
import * as material from '@everlight/rendering/material'
import * as texture from '@everlight/rendering/texture'
import * as analysis from 'everlight-engine/observation/analysis'
import { readFileSync } from 'node:fs'

const host = {
  functions: material.materialPrimitives,
  palette: material.materialPalette,
  environment: { 'room@1': '1', 'finish@1': '1' },
}
function value(r) {
  if (!r.ok) throw Error(JSON.stringify(r.error))
  return r.value
}
export function sample(seed = 7, gain = 0.2) {
  const graph = material.createMaterialGraph({
    ...host,
    definitions: texture.definitions('mossCushions@1', 'clothDetail@1'),
  })
  const ref = (ref, port) => (port ? { ref, port } : { ref })
  const add = (as, use, options) => ({ op: 'add', as, use, options })
  const coverage = ref('patch', 'moss_cover')
  const state = value(
    graph.apply([
      add('patch', 'mossCushions@1', {
        habitatSeed: seed,
        cellSeed: seed + 1,
        habitatScale: 0.022,
        cellScale: 0.009,
      }),
      add('yarn', 'clothDetail@1', { yarnSeed: seed + 2, fiberSeed: seed + 3, speckleSeed: seed + 4 }),
      add('grain', 'combine@1', { op: 'multiply', left: ref('yarn', 'detail'), right: coverage }),
      add('finishVariation', 'remap@1', {
        from: ref('grain'),
        source: [0, 0.8],
        target: [0.55, 0.55 + gain],
      }),
      add('dye', 'pigment@1', { mask: coverage, dark: [0.06, 0.09, 0.12], light: [0.45, 0.32, 0.18] }),
      add('face', 'surface@1', {
        color: ref('dye'),
        roughness: ref('finishVariation'),
        relief: coverage,
        depthM: 0.001,
      }),
      { op: 'output', as: 'face' },
    ]),
  )
  if (!state.valid) throw Error(JSON.stringify(state.issues))
  return {
    bundle: material.packMaterialGraph(graph.save(), host),
    render: { width: 128, height: 128, extentM: [0.04, 0.04], samples: 1 },
  }
}
export function bake(doc, digest) {
  const state = material.restoreMaterialGraph(doc.bundle, host, digest).read()
  if (
    !state.valid ||
    state.digest !== state.lastGoodDigest ||
    doc.bundle.graph.source.bindings?.length ||
    state.plan.steps.some((s) => s.reads.length || s.op === 'imageMask')
  )
    throw Error('Expected a procedural graph')
  const tile = material.bakeMaterial(state.plan.surface, doc.render)
  return material.materialSpatialTile(tile, doc.render.extentM, digest, 'valid')
}
function bind(observation, plan) {
  const bound = texture.bind(plan, observation)
  if (bound.state !== 'ok') throw Error(bound.slot + ' ' + bound.reason)
  return bound.bindings
}
export async function observe(observation, plan) {
  return value(await analysis.execute(plan, bind(observation, plan)))
}
// Accept the same registered observations for measured and baked materials.
export async function compare(reference, candidate) {
  const plan = value(analysis.compile(analysis.request(texture.profile())))
  const a = bind(reference, plan),
    b = bind(candidate, plan)
  const baseline = value(await analysis.execute(plan, a))
  const current = value(await analysis.execute(plan, b))
  const report = analysis.compare(baseline, current)
  const bands = {}
  for (const role of ['height', 'luminance']) {
    const residuals = await analysis.scaleResiduals(a[role], b[role])
    bands[role] = residuals.state === 'ok' ? residuals.rows : residuals
  }
  return {
    features: report.rows.map(({ feature, state, reference, candidate, delta, distance, reason }) => ({
      feature,
      state,
      reference,
      candidate,
      delta,
      distance,
      reason,
    })),
    bands,
  }
}
if (import.meta.main) {
  const [action, file, digest] = process.argv.slice(2)
  if (action === 'bundle') console.log(JSON.stringify(sample()))
  else if (action === 'compare') {
    const args = process.argv.slice(3)
    if (args.length !== 0 && args.length !== 4)
      throw Error('compare [<reference> <digest> <candidate> <digest>]')
    const read = (i) => bake(JSON.parse(readFileSync(args[i], 'utf8')), args[i + 1])
    const example = (gain) => {
      const doc = sample(7, gain)
      return bake(doc, doc.bundle.digest)
    }
    const result = args.length
      ? await compare(read(0), read(2))
      : await compare(example(0.2), example(-0.2))
    console.log(JSON.stringify(result, null, 2))
  } else if (action === 'inspect' && file && digest) {
    const plan = value(
      analysis.compile(
        analysis.request(texture.profile(), [
          'brightness',
          'elevation',
          'finish',
          'heightRoughness',
          'heightLuma',
          'roughnessLuma',
        ]),
      ),
    )
    const observation = bake(JSON.parse(readFileSync(file, 'utf8')), digest)
    const descriptor = await observe(observation, plan)
    console.log(JSON.stringify(descriptor.features, null, 2))
  } else throw Error('texture.mjs bundle | inspect <file> <expected digest> | compare')
}
