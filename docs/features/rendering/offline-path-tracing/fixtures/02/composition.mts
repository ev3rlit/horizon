// 02 design probe. Current public API only. No path-tracing executor or GPU.
import assert from 'node:assert/strict'
import { isDeepStrictEqual } from 'node:util'
import { render } from '@everlight/rendering'
import {
  brdf,
  surfaceShading,
  declareField,
  evaluateField,
  fields as F,
  type SpatialField,
} from '@everlight/rendering/features'
import {
  materialSource,
  materialPrimitives,
  surface,
  field as M,
  layer,
  defineMaterial,
  sampleMaterial,
  type Surface,
  type Field,
} from '@everlight/rendering/material'

const seconds = F.time()
const phase = F.fract(F.divide(seconds, 12))
const vertical = (weight: number) =>
  F.length(F.join(F.distance(0, -60), F.multiply(F.subtract(F.altitude(), 72), weight)))
function sweep(distance: SpatialField, reachM: number) {
  assert.ok(Number.isFinite(reachM) && reachM > 0)
  const fade = F.multiply(F.input('survey.gain'), F.smooth(phase, 0, 0.026), F.smooth(phase, 1, 0.86))
  const gap = F.subtract(phase, F.divide(distance, reachM))
  const d = F.absolute(gap)
  return {
    front: F.multiply(fade, F.smooth(d, 0.0035, 0.00045)),
    passed: F.multiply(fade, F.smooth(gap, -0.002, 0.016)),
    halo: F.multiply(fade, F.exponential(F.multiply(-63, d))),
  }
}
const waves = (wave: ReturnType<typeof sweep>) =>
  render.compose(
    ...Object.entries(wave).map(([name, value]) =>
      declareField('survey.' + name, value, {
        slot: true,
        space: 'world',
        range: [0, 1.5],
        unit: '1',
        version: 1,
      }),
    ),
  )
const finish = {
  id: 'paint',
  body: {
    version: 1,
    compose: [
      { use: 'surface@1', options: { as: 'paint', color: [0.045, 0.038, 0.03], roughness: 0.8 } },
    ],
  },
  out: { ref: 'paint' },
}
const library = materialSource({ functions: materialPrimitives })
const result = library.resolve(JSON.parse(JSON.stringify(finish)))
if (!result.ok) assert.fail(JSON.stringify(result.error))
const paint = result.value.surface
const metal = surface.of({ color: [0.24, 0.21, 0.18], metallic: 1, roughness: 0.34 })
const erode = (base: Surface, wear: Field) =>
  surface.displace(surface.layers(base, layer(metal, wear)), M.invert(wear), {
    gain: 0,
    amplitudeM: 0.002,
    datumM: -0.002,
  })
const skin = erode(paint, M.constant(0.5))
const rail = surface.with(skin, { roughness: 0.65 })
const height = (base: Surface) => {
  const s = sampleMaterial(base, [0, 0], 0.0005)
  return s.heightM - s.depth / 2
}
assert.ok(Math.abs(height(skin) + 0.002) < 1e-7)
assert.equal(height(rail), height(skin))
const shading = render.extend(surfaceShading(), brdf.diffuse.lambert())
const shotPart = (id: string, wave: ReturnType<typeof sweep>, name: string, coat: Surface) =>
  render.define(id, render.compose(waves(wave), shading, defineMaterial(name, coat)))
const tower = sweep(vertical(0.66), 108)
const desert = sweep(F.distance(0, 0), 64)
const scenes = [
  shotPart('structure', tower, 'steel', rail),
  shotPart('desert', desert, 'obsidian', skin),
]
const edits = [
  { wave: sweep(vertical(1), 108), center: [0, 72 + 69.12, -60] as const },
  { wave: sweep(F.distance(0, 0), 80), center: [51.2, 5, 0] as const },
]
const replaceWaves = (wave: ReturnType<typeof sweep>) =>
  render.compose(
    ...waves(wave).map((part) => {
      const field = part.features.find((feature) => feature.id === part.id)
      assert.ok(field)
      return render.override(field)
    }),
  )
const inputs = { 'time.seconds': 7.68, 'survey.gain': 1 }
assert.equal(evaluateField(tower.front, { inputs })(0, 72 + 69.12 / 0.66, -60), 1)
assert.equal(evaluateField(desert.front, { inputs })(40.96, 5, 0), 1)
for (const [i, doc] of scenes.entries()) {
  const saved = render.parse(render.serialize(doc))
  assert.equal(render.hash(saved), render.hash(doc))
  const { wave, center } = edits[i]!
  assert.equal(evaluateField(wave.front, { inputs })(center[0], center[1], center[2]), 1)
  const changed = render.define('renamed', saved, replaceWaves(wave))
  assert.deepEqual(changed.materials, saved.materials)
  const reopened = render.parse(render.serialize(changed))
  const prior = saved.features.filter(
    (f) =>
      !isDeepStrictEqual(
        f,
        reopened.features.find((other) => other.id === f.id),
      ),
  )
  assert.equal(prior.length, 3)
  const reset = render.define(doc.id, reopened, prior.reverse().map(render.override))
  assert.deepEqual(reset.features, saved.features)
  const derived = render.define(
    doc.id + '.variant',
    reset,
    render.override(defineMaterial(saved.materials[0]!.id, erode(paint, M.constant(1)))),
  )
  assert.notDeepEqual(derived.materials, saved.materials)
  const restored = render.define(doc.id, derived, render.override(saved.materials[0]!))
  assert.deepEqual(restored.materials, saved.materials)
  assert.deepEqual(restored.features, saved.features)
}

// The policy is only a parameter declaration. An empty build contributes no render passes.
const samples = render.defineFeature({
  id: 'output.samples',
  version: 1,
  category: 'output',
  description: 'Prefix of one sample sequence.',
  parameters: {
    spp: render.parameter.integer(16, 'Paths per pixel and shutter time.', { minimum: 1 }),
    seed: render.parameter.integer(1306, 'Sequence seed.', { minimum: 0 }),
  },
  build: () => [],
})
const draft = render.define('draft', samples())
const saved = render.parse(render.serialize(draft))
const old = saved.features[0]!
const rebuildIssue = (e: unknown) =>
  (e as { data?: { code?: string } }).data?.code === 'render.definition'
assert.throws(() => render.withParameters(old, { spp: 256 }), rebuildIssue)
const seed = old.parameters.seed!.value
assert.ok(typeof seed === 'number')
const master = render.define('master', saved, render.override(samples({ spp: 256, seed })))
assert.equal(old.parameters.spp!.value, 16)
assert.equal(master.features[0]!.parameters.spp!.value, 256)
const without = render.define('missing', master, render.remove('output.samples', 'feature'))
assert.equal(without.features.length, 0)
assert.deepEqual(render.define('restored', without, samples()).features, draft.features)
assert.throws(() => render.define('conflict', draft, samples({ spp: 64 })))
assert.throws(() => samples({ spp: 0 }))
console.log(
  JSON.stringify({
    parts: scenes.map((d) => [d.id, d.materials[0]!.id]),
    editedCenters: edits.map((e) => e.center),
    signedMm: Math.round(height(skin) * 1000),
    recorded: old.parameters.spp!.value,
    replaced: master.features[0]!.parameters.spp!.value,
    afterRemove: without.features.length,
    loadedWithParameters: 'render.definition',
    passes: old.implementations.flatMap((i) => i.passes ?? []).length,
  }),
)
