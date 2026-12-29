// Decisions on the frozen graphs. Recording profiles exercise legality and work estimates.
// No device, pre-measured latency or cache of reference maps participates in this check.
import { strict as assert } from 'node:assert'
import { writeFileSync, readFileSync } from 'node:fs'
import { createRecordingDevice } from '../../../../../packages/rendering/src/backend'
import { planMaterialView, field, surface } from '@everlight/rendering/material'
import { catalogSpecimen, specimen } from '../../../../../examples/rendering/materials/sphere/specimen'
import { sphereSession, bakeSphereMaps } from '../../../../../examples/rendering/materials/sphere/bake'
import { lines, hash } from './reference.mjs'
import { catalogEntry, composeCatalogEntry } from '../../../../../examples/rendering/materials/catalog'
import { sealedLog, store } from '../microstructure/evidence.mjs'

const current = process.argv.includes('--microstructure')
function open(id: string) {
  if (current) return specimen(id)
  // Reconstruct the first 04B release in memory for the historical check.
  return catalogSpecimen(composeCatalogEntry({ ...catalogEntry(id), microstructure: undefined }))
}

const budgetBytes = 64 * 1024 * 1024
const cases = [
  { key: 'edit', uv: [0, 0, 1, 1], pixels: [96, 96], frames: 1, resolution: 128 },
  { key: 'stable', uv: [0, 0, 1, 1], pixels: [480, 450], frames: 120, resolution: 512 },
  { key: 'overlap', uv: [0.25, 0.25, 0.75, 0.75], pixels: [456, 400], frames: 120, resolution: 1024 },
  {
    key: 'macro',
    uv: [0.375, 0.375, 0.4375, 0.4375],
    pixels: [437, 401],
    frames: 120,
    resolution: 8192,
  },
] as const
const profiles = [true, false].map((compute) => ({
  compute,
  capabilities: createRecordingDevice({ compute }).capabilities,
}))
const graph = new Map(
  (current ? sealedLog('frozen-graphs.jsonl.gz') : lines('frozen-graphs.jsonl'))
    .filter((o) => o.stage === 'final')
    .map((o) => [o.name, o]),
)
const sample = process.argv.includes('--probe')
const picks = lines('after.jsonl').filter(
  (r) => !sample || ['concrete_wall_005', 'hessian_230', 'skin', 'gold', 'wet_mud'].includes(r.id),
)
const records = []
const tally: Record<
  string,
  { n: number; direct: number; baked: number; hybrid: number; peakBytes: number; maxSharedPages: number }
> = {}
for (const { id } of picks) {
  const model = open(id)
  const { plan, original } = model
  assert.ok(plan)
  const body = hash(JSON.stringify(original))
  assert.equal(body, graph.get(id)?.key, id)
  const wet = surface.wet(plan.surface, field.input('test.rain'))
  const selected = []
  for (const { compute, capabilities } of profiles)
    for (const request of cases) {
      const { key, uv, pixels, frames, resolution } = request
      const shared = key === 'overlap'
      const views = shared
        ? [
            { uv, pixels },
            { uv, pixels },
          ]
        : [{ uv, pixels }]
      const result = planMaterialView('view', shared ? wet : plan.surface, {
        mode: 'auto',
        capabilities,
        frames,
        budgetBytes,
        views,
        extentM: original.catalog!.extentM!,
      })
      const { demand, selected: mode, candidates, samples } = result
      const choice = candidates.find((c) => c.mode === mode)!
      assert.equal(demand.resolution, resolution, id + ' ' + key)
      assert.equal(samples, resolution >= 1024 ? 4 : 1)
      assert.equal(demand.visiblePixels, pixels[0] * pixels[1] * views.length)
      assert.equal(
        new Set(demand.pages.map((p) => p.mip + '/' + p.x + '/' + p.y)).size,
        demand.pages.length,
      )
      if (shared) {
        assert.equal(demand.pages.length, 16)
        assert.equal(
          demand.pages.reduce((a, p) => a + p.coverage, 0),
          demand.visiblePixels,
        )
        assert.notEqual(mode, 'baked')
      }
      assert.ok(!result.measured && !choice.reasons.length && choice.bytes <= budgetBytes)
      assert.equal(
        choice.work,
        Math.min(...candidates.filter((c) => !c.reasons.length).map((c) => c.work)),
      )
      if (key === 'macro') assert.equal(mode, 'direct')
      const k = (compute ? 'compute' : 'raster') + '/' + key
      const slot = (tally[k] ??= {
        n: 0,
        direct: 0,
        baked: 0,
        hybrid: 0,
        peakBytes: 0,
        maxSharedPages: 0,
      })
      slot[mode]++
      slot.n++
      slot.peakBytes = Math.max(slot.peakBytes, choice.bytes)
      slot.maxSharedPages = Math.max(slot.maxSharedPages, demand.pages.length)
      selected.push(mode)
    }
  records.push({ id, body, selected })
}
const controls = []
for (const id of [
  'concrete_wall_005',
  'bark_willow_02',
  'moon_track_02',
  'hessian_230',
  'aerial_rocks_02',
  'concrete_debris',
]) {
  const model = open(id)
  const session = sphereSession()
  const sampleAt = (source: typeof model.original) => bakeSphereMaps({ source, size: 48 }, session)
  sampleAt(model.original)
  const cold = session.evaluator.status()
  const edits = []
  for (const roughness of [0.38, 0.46, 0.42, 0.83]) {
    const source = model.edit({ roughness })
    const warm = sampleAt(source),
      stats = session.evaluator.status()
    const fresh = bakeSphereMaps({ source, size: 48 })
    assert.deepEqual(warm, fresh)
    assert.ok(stats.reused > 0 && stats.executed < cold.executed)
    edits.push({
      roughness,
      ...stats,
      bytes: hash(Buffer.concat([warm.color, warm.normal, warm.orm, warm.height])),
    })
  }
  controls.push({ id, cold, edits })
}
console.log(
  tally,
  controls.map((c) => [c.id, c.cold.executed, ...c.edits.map((e) => e.executed)]),
)
if (!sample) {
  assert.equal(records.length, 903)
  const summary = {
    scope:
      'Recording profiles, estimates only. Overlap is two views sharing a live rain layer. 48x48 CPU controls verify edits against an empty cache.',
    budgetBytes,
    cases,
    profiles: ['compute', 'raster'],
    tally,
    controls,
  }
  for (const [key, value] of Object.entries({
    'view-planning.json': JSON.stringify(summary, null, 2) + '\n',
    'view-observations.jsonl': records.map((r) => JSON.stringify(r) + '\n').join(''),
  })) {
    if (current) {
      store(key, value, !process.argv.includes('--verify'))
      continue
    }
    const url = new URL(key, import.meta.url)
    if (process.argv.includes('--verify')) assert.equal(hash(readFileSync(url)), hash(value))
    else writeFileSync(url, value)
  }
}
