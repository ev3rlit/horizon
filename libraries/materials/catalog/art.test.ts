import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import {
  bakeMaterial,
  createMaterialGraph,
  materialPalette,
  materialPrimitives,
  materialSource,
  materialSignature,
  type MaterialDefinition,
  type MaterialTile,
} from '@everlight/rendering/material'
import { catalogEntries, catalogEntry, openCatalogEntry } from './index'
import { phDefinitions } from './art'

const config = { functions: materialPrimitives, palette: materialPalette }
const ph = catalogEntries.filter((e) => e.use.startsWith('catalog.ph.'))
const ok = <T>(result: { ok: true; value: T } | { ok: false; error: unknown }): T => {
  if (!result.ok) assert.fail(JSON.stringify(result.error))
  return result.value
}
const graph = (key: string, variant?: string) => {
  const source = JSON.stringify(openCatalogEntry(key, variant))
  const graph = createMaterialGraph({ ...config, source })
  assert.ok(graph.read().valid, JSON.stringify(graph.read().issues))
  return graph
}
const channel = (tile: MaterialTile, k: number) =>
  tile.planes[Math.floor(k / 4)].filter((_, i) => i % 4 === k % 4)
const grid = (side: number, n = 18) => ({ width: n, height: n, extentM: [side, side] as const })

// A public MaterialDefinition can contain an unparsed authoring document.
function composition(body: unknown) {
  assert.ok(body && typeof body === 'object' && 'compose' in body && Array.isArray(body.compose))
  return body.compose.map((step: unknown) => {
    assert.ok(step && typeof step === 'object' && 'use' in step && typeof step.use === 'string')
    assert.ok(
      'options' in step && step.options && typeof step.options === 'object' && 'as' in step.options,
    )
    return { use: step.use, options: step.options }
  })
}

test('all PH entries expose distinct executable bodies and share pinned motifs', () => {
  const signatures = new Set<string>()
  const motifs = new Map<string, MaterialDefinition>()
  const paths = new Set<string>()
  const blocked: string[] = []
  const withDetail: string[] = []
  for (const e of ph) {
    const definitions = phDefinitions(e)
    const root = definitions.at(-1)!
    assert.equal(root.use, e.use)
    assert.equal(materialSignature({ ...config, definitions }, e.use).value.kind, 'surface')
    const body = JSON.stringify({ inputs: root.inputs, body: root.body, outputs: root.outputs })
    // Exclude catalog ID, labels and the seed from the distinction.
    assert.ok(!body.includes(e.use))
    assert.deepEqual(root.inputs.seed, { kind: 'number', min: 0, max: 1e6, default: 7, unit: 'seed' })
    assert.ok(!signatures.has(body), e.id)
    signatures.add(body)
    paths.add(e.route)
    for (const d of definitions.slice(0, -1)) {
      if (motifs.has(d.use)) assert.deepEqual(d, motifs.get(d.use))
      else motifs.set(d.use, d)
    }
    const steps = composition(root.body)
    const needsDetail = steps.some(
      (step) =>
        (step.options.as === 'layout' || step.options.as === 'ornament') &&
        (step.use === 'motif.patch@2' || step.use === 'motif.joint@2'),
    )
    const bands = steps.filter((step) => step.use === 'field.detailBand@1')
    assert.equal(Boolean(e.microstructure), needsDetail, e.id)
    assert.equal(bands.length, needsDetail ? (e.microstructure?.foundation ? 3 : 2) : 0, e.id)
    for (const key of ['lumaDetail', 'lumaSizeM', 'normalDepthM', 'normalSizeM'])
      assert.equal(Object.hasOwn(root.inputs, key), needsDetail, e.id)
    if (needsDetail) withDetail.push(e.id)
    const plan = ok(
      materialSource({ ...config, definitions }).resolve({
        id: 'swatch',
        body: { version: 1, compose: [{ use: e.use, options: { as: 'entry', seed: 7 } }] },
        out: { ref: 'entry', port: 'value' },
      }),
    )
    assert.ok(
      plan.steps.every((step) => !step.reads.length && step.op !== 'imageMask'),
      e.id,
    )
    if (!e.extentM) {
      blocked.push(e.id)
      continue
    }
    const tile = bakeMaterial(plan.surface, { width: 8, height: 8, extentM: e.extentM })
    assert.ok(
      tile.planes.every((p) => p.every(Number.isFinite)),
      e.id,
    )
    assert.ok(new Set(channel(tile, 0)).size > 1, e.id)
  }
  assert.equal(signatures.size, 878)
  assert.equal(paths.size, 148)
  assert.equal(withDetail.length, 608)
  assert.equal([...motifs.keys()].filter((key) => key.startsWith('motif.')).length, 12)
  assert.deepEqual(
    [...motifs.keys()].filter((key) => !key.startsWith('motif.')),
    ['field.detailBand@1'],
  )
  assert.deepEqual(blocked, [])
})

test('public controls change wall pores, oak grain and the second motif independently', () => {
  for (const key of ['concrete_wall_005', 'black_oak_veneer']) {
    const graph0 = graph(key)
    const area = grid(key === 'concrete_wall_005' ? 0.044 : 0.05, 24)
    const sample = () => ok(graph0.inspect('material', 'value', area))
    const a = sample()
    ok(graph0.apply({ op: 'set', as: 'material', input: 'strength', value: 0 }))
    const b = sample()
    if (key === 'black_oak_veneer') {
      assert.deepEqual(channel(a, 11), channel(b, 11))
      assert.notDeepEqual(channel(a, 0), channel(b, 0))
    } else {
      assert.notDeepEqual(channel(a, 11), channel(b, 11))
      assert.ok(channel(a, 11).every((x, i) => x <= channel(b, 11)[i]))
    }
    ok(graph0.undo())
    assert.deepEqual(sample(), a)
    ok(graph0.apply({ op: 'inline', as: 'material' }))
    ok(graph0.apply({ op: 'inline', as: 'layout' }))
    ok(graph0.apply({ op: 'inline', as: 'ornament' }))
    const out = graph0.read().out!
    assert.deepEqual(ok(graph0.inspect(out.ref, out.port!, area)), a)
    assert.equal(graph0.read().valid, true)
  }
})

test('alternate reflectance ramps preserve shape and roughness', () => {
  let alternatives = 0
  for (const e of ph) {
    for (const variant of Object.keys(e.colors)) {
      const area = grid(0.05)
      const primary = ok(graph(e.id).inspect('material', 'value', area))
      const alternate = ok(graph(e.id, variant).inspect('material', 'value', area))
      assert.notDeepEqual(primary.planes[0], alternate.planes[0], e.id)
      assert.deepEqual(primary.planes.slice(1), alternate.planes.slice(1), e.id)
      alternatives++
    }
  }
  assert.equal(alternatives, 7)
})

test('herringbone joins two-cell pieces without filling the alternating seams', () => {
  const g = graph('herringbone_brick')
  ok(
    g.apply([
      { op: 'set', as: 'material', input: 'direction', value: 0 },
      { op: 'set', as: 'material', input: 'pitchM', value: 0.1 },
    ]),
  )
  // Sample 0.4 m across a repeat with a single texel at every expected joint.
  const tile = ok(g.inspect('material', 'fill', grid(0.4, 65)))
  const mask = channel(tile, 0)
  // The first horizontal bar bridges x=1 at y=0.5. The rightmost
  // vertical bar crosses y=1 at x=3.5, while its neighbour ends there.
  for (const [x, y, inside] of [
    [0, 0, false],
    [1, 0.5, true],
    [1, 1.5, false],
    [3.5, 1, true],
    [2.5, 1, false],
  ] as const) {
    const u = Math.round((x * 65) / 4 - 0.5),
      v = Math.round((y * 65) / 4 - 0.5)
    assert.equal(mask[(64 - v) * 65 + u] > 0.5, inside, JSON.stringify([x, y]))
  }
})

test('openwork changes coverage, with both holes and solid material at the physical pitch', () => {
  const open = ph.filter((e) => e.join === 'open')
  assert.equal(open.length, 4)
  for (const e of open) {
    const g = graph(e.id)
    const width = Number(g.read().calls[0].options.pitchM) * 4
    const tile = ok(g.inspect('material', 'value', grid(width, 36)))
    const alpha = channel(tile, 3)
    assert.ok(Math.min(...alpha) < 0.1 && Math.max(...alpha) > 0.9, e.id)
    assert.ok(g.read().plan!.steps.some((s) => s.op === 'cut'))
    ok(g.apply({ op: 'inline', as: 'material' }))
    assert.equal(
      g.apply({ op: 'connect', as: 'perforated', input: 'mask', from: { ref: 'frame', port: 'value' } })
        .ok,
      false,
    )
  }
})

test('missing reference values fail only the affected entry', () => {
  const e = catalogEntry('black_oak_veneer')
  assert.throws(() => phDefinitions({ ...e, palette: null }), /black_oak_veneer/)
  assert.ok(phDefinitions(e).length > 1)
})

test('polishing a painted finish reaches the exposed film without moving its relief', () => {
  for (const id of ['stained_pine', 'blue_metal_plate']) {
    const session = graph(id)
    const area = { width: 24, height: 24, extentM: catalogEntry(id).extentM! }
    const set = (input: string, value: number) =>
      ok(session.apply({ op: 'set', as: 'material', input, value }))
    const sample = () => ok(session.inspect('material', 'value', area))
    set('seed', 7)
    const original = sample()
    set('strength', 0)
    const plain = sample()
    const polished = channel(original, 4)
    const unpolished = channel(plain, 4)
    assert.ok(
      polished.some((v, i) => unpolished[i] - v > 0.001),
      id,
    )
    for (const n of [0, 1, 2, 3, 5, 11]) assert.deepEqual(channel(original, n), channel(plain, n), id)
    set('roughness', 0.06)
    const glossy = channel(sample(), 4)
    assert.ok(
      glossy.some((v, i) => unpolished[i] - v > 0.0001),
      id,
    )
    ok(session.undo())
    ok(session.undo())
    assert.deepEqual(sample(), original)
  }
})

test('joint and patch keep pigment and height edits independent through undo, save and inline', () => {
  for (const key of ['concrete_wall_009', 'brick_wall_11', 'brown_planks_05']) {
    const model = graph(key)
    const inspect = () => {
      const { ref, port } = model.read().out!
      return ok(model.inspect(ref, port!, grid(0.036, 32)))
    }
    const apply = (input: string, value: number) =>
      ok(model.apply({ op: 'set', as: 'material', input, value }))
    const bound = phDefinitions(catalogEntry(key)).at(-1)!.inputs.normalDepthM
    assert.ok(bound.kind === 'number' && bound.max > 0 && bound.min === 0)
    const depth = Math.min(0.0009, bound.max / 2)
    apply('lumaDetail', 0)
    apply('lumaSizeM', 0.007)
    apply('normalDepthM', 0)
    apply('normalSizeM', 0.011)
    const off = inspect()
    apply('lumaDetail', 0.46)
    const bright = inspect()
    assert.notDeepEqual(channel(bright, 0), channel(off, 0), key)
    assert.deepEqual(channel(bright, 3), channel(off, 3), key)
    assert.deepEqual(bright.planes.slice(1), off.planes.slice(1), key)
    apply('normalDepthM', depth)
    const both = inspect()
    assert.deepEqual(both.planes.slice(0, 2), bright.planes.slice(0, 2), key)
    for (const c of [8, 9, 11]) assert.notDeepEqual(channel(both, c), channel(bright, c), key)
    apply('lumaSizeM', 0.014)
    const coarse = inspect()
    assert.notDeepEqual(coarse.planes[0], both.planes[0])
    assert.deepEqual(coarse.planes.slice(1), both.planes.slice(1))
    ok(model.undo())
    assert.deepEqual(inspect(), both)
    apply('normalSizeM', 0.005)
    const fine = inspect()
    assert.deepEqual(fine.planes.slice(0, 2), both.planes.slice(0, 2))
    assert.notDeepEqual(fine.planes[2], both.planes[2])
    apply('lumaDetail', 0)
    const relief = inspect()
    assert.deepEqual(relief.planes.slice(0, 2), off.planes.slice(0, 2))
    assert.deepEqual(relief.planes.slice(2), fine.planes.slice(2))
    apply('normalDepthM', 0)
    assert.deepEqual(inspect(), off)
    ok(model.undo())
    ok(model.undo())
    assert.deepEqual(inspect(), fine)
    ok(model.apply({ op: 'inline', as: 'material' }))
    ok(model.apply({ op: 'inline', as: 'pigmentGrain' }))
    ok(model.apply({ op: 'inline', as: 'reliefGrain' }))
    assert.deepEqual(inspect(), fine)
    const file = model.save()
    const restored = createMaterialGraph({ ...config, source: JSON.stringify(file) })
    assert.equal(restored.read().digest, model.read().digest)
    assert.ok(restored.read().valid)
  }
})
