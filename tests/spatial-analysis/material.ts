import assert from 'node:assert/strict'
import * as material from '@everlight/rendering/material'
import { catalogHost, openCatalogEntry } from '../../examples/rendering/materials/catalog'
import { referenceFixture, id } from './reference.mjs'

type Surface = material.MaterialObservation
export function fullSet({ samples: s }: Surface): material.MaterialSampleSet {
  assert.ok(s.extentM && s.color && s.heightM && s.roughness && s.normal && s.metallic)
  return { ...s, extentM: s.extentM, color: s.color, roughness: s.roughness }
}
export function channel(surface: Surface, role: material.MaterialObservationChannel) {
  const result = material.materialSpatialSource(surface, role)
  assert.equal(result.state, 'ok')
  return result.source
}
export function bind(
  surface: Surface,
  role: material.MaterialObservationChannel = 'roughness',
  width = surface.samples.width,
) {
  return {
    h: channel(surface, 'height'),
    v: channel(surface, role),
    roi: [
      [0, 0],
      [width, surface.samples.height],
    ] as const,
  }
}

export function materialFixture() {
  const { set, commit } = referenceFixture()
  const reference: Surface = {
    samples: set,
    commit,
    datum: 'neutral',
    normalY: 'up',
    colorEncoding: 'linear',
    boundary: 'valid',
  }
  const shift64: Surface = {
    ...reference,
    commit: commit + '-shift64',
    samples: { ...set, roughness: set.roughness.map((_, i) => set.roughness[i ^ 64]) },
  }
  const graph = material.createMaterialGraph({ ...catalogHost, source: openCatalogEntry(id) })
  const base = graph.read()
  const { width, height, extentM } = set
  function bake(state: typeof base) {
    assert.ok(state.valid && state.plan && state.lastGoodDigest === state.digest)
    assert.deepEqual(state.catalog?.extentM, extentM)
    assert.ok(state.plan.steps.every((s) => s.reads.length === 0 && s.op !== 'imageMask'))
    const tile = material.bakeMaterial(state.plan.surface, { width, height, extentM })
    return material.materialSpatialTile(tile, extentM, state.digest, 'valid')
  }
  function edit(edits: Parameters<typeof graph.propose>[0]) {
    const result = graph.propose(edits, base.digest)
    assert.equal(graph.read().digest, base.digest)
    assert.ok(result.ok)
    return bake(result.value)
  }
  function controls(seed: number) {
    const setup = seed === 7 ? [] : [{ op: 'set' as const, as: 'material', input: 'seed', value: seed }]
    const candidate = seed === 7 ? bake(base) : edit(setup)
    const edited = edit([
      ...setup,
      { op: 'inline', as: 'material' },
      { op: 'connect', as: 'pores', input: 'amount', from: { ref: 'pigmentGrain', port: 'value' } },
    ])
    return { candidate, edited }
  }
  const { candidate, edited } = controls(7)
  const bindings = {
    reference: bind(reference),
    leftHalf: bind(reference, 'roughness', 64),
    shift64: bind(shift64),
    candidate: bind(candidate),
    edited: bind(edited),
    Yref: bind(reference, 'luminance'),
    Ybase: bind(candidate, 'luminance'),
    Yedit: bind(edited, 'luminance'),
  }
  return { reference, shift64, candidate, edited, bindings, edit, controls }
}
