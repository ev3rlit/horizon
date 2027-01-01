// A calibration signal with a reversible roughness response.
import assert from 'node:assert/strict'
import { readFileSync, realpathSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import * as a from 'everlight-engine/observation/analysis'
import {
  materialPrimitives,
  materialPalette,
  createMaterialGraph,
  packMaterialGraph,
  restoreMaterialGraph,
  bakeMaterial,
  materialSpatialTile,
  materialSpatialSource,
} from '@everlight/rendering/material'

const host = {
  functions: materialPrimitives,
  palette: materialPalette,
  environment: { 'room@1': '1', 'finish@1': '1' },
}
function value(result) {
  if (!result.ok) throw Error(JSON.stringify(result.error))
  return result.value
}

export function sample(invert = false, seed = 7) {
  const graph = createMaterialGraph({ ...host, finish: 'probe' })
  const state = value(
    graph.apply([
      { op: 'add', as: 'signal', use: 'noise@1', options: { seed, octaves: 1, sizeM: 0.04 } },
      {
        op: 'add',
        as: 'level',
        use: 'remap@1',
        options: { from: { ref: 'signal' }, target: [0.2, 0.8] },
      },
      {
        op: 'add',
        as: 'response',
        use: 'remap@1',
        options: { from: { ref: 'level' }, source: [0, 1], target: invert ? [1, 0] : [0, 1] },
      },
      { op: 'add', as: 'film', use: 'surface@1', options: { color: [0.4, 0.4, 0.4], depthM: 0.002 } },
      { op: 'connect', as: 'film', input: 'relief', from: { ref: 'level' } },
      { op: 'connect', as: 'film', input: 'roughness', from: { ref: 'response' } },
      { op: 'output', as: 'film' },
    ]),
  )
  if (!state.valid) throw Error(JSON.stringify(state.issues))
  return {
    bundle: packMaterialGraph(graph.save(), host),
    render: { width: 32, height: 32, extentM: [0.16, 0.16] },
  }
}

export function replay({ bundle, render }, expectedDigest) {
  const state = restoreMaterialGraph(bundle, host, expectedDigest).read()
  if (!state.valid || state.lastGoodDigest !== state.digest) throw Error('Invalid draft')
  const { surface, steps } = state.plan
  if (bundle.graph.source.bindings?.length || steps.some((s) => s.reads.length || s.op === 'imageMask'))
    throw Error('Expected a self-contained procedural surface')
  const { width, height, extentM, samples = 1 } = render
  const tile = bakeMaterial(surface, { width, height, extentM, samples })
  const observation = materialSpatialTile(tile, extentM, expectedDigest, 'valid')
  const channel = (name) => {
    const result = materialSpatialSource(observation, name)
    if (result.state !== 'ok') throw Error(result.reason)
    return result.source
  }
  return { height: channel('height'), roughness: channel('roughness') }
}

const h = a.input('height', { quantity: 'height', unit: 'm' })
const r = a.input('roughness', { quantity: 'ratio', unit: 'normalized' })
export const profile = a.profile({ level: a.moments(h), response: a.correlation(a.pair(h, r)) })
const plan = value(a.compile(a.request(profile)))
export async function observe(bindings) {
  return value(await a.execute(plan, bindings))
}

async function checkGpu() {
  const { withGpuPage } = await import('../../../packages/rendering/tools/gpu-page.ts')
  const seeds = [7, 7, 11, 7]
  const input = { doc: sample(false, seeds[0]), request: a.request(profile, ['response']), seeds }
  const result = await withGpuPage(
    'skills/everlight/scripts/material-device.mjs',
    (page) => page.evaluate((data) => globalThis.checkMaterialPair(data), input),
    { tsconfig: 'tsconfig.json' },
  )
  assert.equal(result.rows.length, seeds.length)
  for (const [i, row] of result.rows.entries()) {
    const doc = sample(false, seeds[i])
    const { features } = await observe(replay(doc, doc.bundle.digest))
    assert.equal(row.ran, seeds[i] === seeds[i - 1] ? 0 : result.stages)
    assert.equal(row.count, doc.render.width * doc.render.height)
    assert.ok(row.correlation !== null && Math.abs(row.correlation - features.response.value) < 1e-5)
    assert.ok(Math.abs(row.mean[0] - features.level.value) < 1e-7)
  }
  assert.notDeepEqual(result.rows[0].mean, result.rows[2].mean)
  assert.deepEqual(result.rows[0].mean, result.rows[3].mean)
  return result
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const [mode = 'compare', digest] = process.argv.slice(2)
  if (mode === 'bundle') console.log(JSON.stringify(sample()))
  else if (mode === 'gpu') console.log(JSON.stringify(await checkGpu(), null, 2))
  else if (mode === 'replay' && digest) {
    const doc = JSON.parse(readFileSync(0, 'utf8'))
    console.log(JSON.stringify((await observe(replay(doc, digest))).features))
  } else if (mode === 'compare') {
    const [reference, candidate] = [sample(), sample(true)].map((doc) => replay(doc, doc.bundle.digest))
    const report = a.compare(await observe(reference), await observe(candidate))
    const residuals = await a.scaleResiduals(reference.height, candidate.height)
    const region = await a.conditionalDescriptor(plan, candidate, [
      { input: 'height', field: 'value', unit: 'm', min: 0 },
    ])
    console.log(
      JSON.stringify(
        {
          rows: a.rows(report, { sort: 'distance' }).rows,
          bands: residuals.rows,
          region:
            region.state === 'ok'
              ? {
                  selected: region.selected,
                  eligible: region.eligible,
                  response: region.descriptor.features.response,
                }
              : region,
        },
        null,
        2,
      ),
    )
  } else throw Error('Use compare, gpu, bundle, or replay <expectedDigest> with JSON on stdin')
}
