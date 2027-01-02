import assert from 'node:assert/strict'
import { test } from 'node:test'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as texture from '@everlight/rendering/texture'
import * as material from '@everlight/rendering/material'
import * as analysis from 'everlight-engine/observation/analysis'
import { sample, bake, observe, compare } from '../skills/everlight/scripts/texture.mjs'

const host = {
  functions: material.materialPrimitives,
  palette: material.materialPalette,
  environment: { 'room@1': '1', 'finish@1': '1' },
}
const add = (as, use, options = {}) => ({ op: 'add', as, use, options })
const inputs = {
  seed: 31,
  spacing: 0.15,
  radius: 0.05,
  cut: 0.4,
  height: 0.4,
  contrast: 0.4,
  contact: 0.4,
  depthM: 0.001,
  period: 0.12,
  pitch: 0.06,
  rotation: 0.5,
  dx: 0,
  dy: 0,
  jitter: 0.3,
  halfWidth: 0.14,
}
test('texture definitions are opt-in and isolated across drafts', () => {
  const [a] = texture.definitions('fallenStem@1', 'fallenStem@1')
  a.body.compose.length = 0
  assert.ok(texture.definitions('fallenStem@1')[0].body.compose.length > 0)
  assert.deepEqual(texture.definitions(), [])
  assert.throws(() => texture.definitions('unknown@9'), RangeError)
  assert.throws(() => texture.definitions('constructor'), RangeError)
  assert.equal(material.createMaterialGraph(host).catalog('fallenStem@1').length, 0)
})
test('every texture function is independently callable using only material primitives', () => {
  assert.equal(texture.names.length, 34)
  for (const use of texture.names) {
    const graph = material.createMaterialGraph({ ...host, definitions: texture.definitions(use) })
    const entry = graph.catalog(use).find((e) => e.use === use)
    assert.ok(entry?.expandable, use)
    const args = Object.fromEntries(
      entry.inputs
        .filter((i) => i.required)
        .map((i) => [i.id, i.kind === 'number' ? inputs[i.id] : { ref: i.kind }]),
    )
    const commands = [
      add('point', 'point@1'),
      add('field', 'noise@1'),
      add('color', 'pigment@1', { mask: { ref: 'field' } }),
      add('surface', 'surface@1', { color: { ref: 'color' } }),
      add('probe', use, args),
    ]
    const output = entry.outputs[0]
    const link = { ref: 'probe', port: output.id }
    if (output.kind === 'point') commands.push(add('project', 'noise@1', { at: link }))
    if (output.kind !== 'surface')
      commands.push(
        add(
          'result',
          'surface@1',
          output.kind === 'color'
            ? { color: link }
            : { relief: output.kind === 'point' ? { ref: 'project' } : link },
        ),
      )
    const result = graph.apply([
      ...commands,
      { op: 'output', as: output.kind === 'surface' ? 'probe' : 'result' },
    ])
    assert.ok(
      result.ok && result.value.valid,
      use + ': ' + JSON.stringify(result.ok ? result.value.issues : result.error),
    )
    const bundle = material.packMaterialGraph(graph.save(), host)
    const restored = material
      .restoreMaterialGraph(JSON.parse(JSON.stringify(bundle)), host, bundle.digest)
      .read()
    assert.equal(restored.valid, true, use)
    assert.equal(restored.lastGoodDigest, restored.digest)
    assert.equal(
      restored.plan.steps.some((s) => s.reads.length || s.op === 'imageMask'),
      false,
    )
    const tile = material.bakeMaterial(restored.plan.surface, {
      extentM: [0.1, 0.1],
      width: 8,
      height: 8,
      samples: 1,
    })
    assert.ok(
      tile.planes.every((p) => p.every(Number.isFinite)),
      use,
    )
  }
})
test('texture observations compose, request only active channels and preserve a missing channel', async () => {
  const doc = sample()
  const observation = bake(doc, doc.bundle.digest)
  const profile = texture.profile()
  const full = analysis.compile(analysis.request(profile)).value
  const measured = await observe(observation, full)
  for (const [name, f] of Object.entries(measured.features)) assert.equal(f.state, 'ok', name)
  const luminance = analysis.input('luminance', { quantity: 'ratio', unit: 'normalized' })
  const extended = analysis.profile({
    ...profile.outputs,
    extra: analysis.histogram(luminance, [0, 0.5, 1]),
  })
  const plan = analysis.compile(analysis.request(extended, ['brightness', 'extra'])).value
  const colorOnly = {
    ...observation,
    samples: { ...observation.samples, heightM: undefined, roughness: undefined },
  }
  assert.deepEqual(plan.required, ['luminance'])
  assert.equal(
    (await observe(colorOnly, plan)).features.brightness.value,
    measured.features.brightness.value,
  )
  assert.deepEqual(texture.bind(full, colorOnly), {
    state: 'need',
    slot: 'height',
    reason: 'missingChannel',
  })
})
test('surface finish changes only on the mask, with identical colour and geometry', async () => {
  const a = sample(7, 0.2),
    b = sample(7, -0.2)
  assert.deepEqual(a.bundle.graph.definitions.map((d) => d.use).sort(), [
    'clothDetail@1',
    'mossCushions@1',
  ])
  const ref = bake(a, a.bundle.digest),
    edited = bake(b, b.bundle.digest)
  for (const key of ['heightM', 'normal', 'color'])
    assert.deepEqual(ref.samples[key], edited.samples[key])
  const r = ref.samples.roughness,
    s = edited.samples.roughness
  assert.ok(r.some((x, i) => x === s[i]))
  assert.ok(r.some((x, i) => x !== s[i]))
  const plan = analysis.compile(analysis.request(texture.profile(), ['heightRoughness'])).value
  assert.ok((await observe(ref, plan)).features.heightRoughness.value > 0.9)
  assert.ok((await observe(edited, plan)).features.heightRoughness.value < -0.9)
  const result = await compare(ref, edited)
  for (const band of [result.bands.height, result.bands.luminance]) {
    assert.equal(band.length, 3)
    assert.ok(band.every((b) => b.distance === 0))
  }
  assert.ok(result.features.find((f) => f.feature === 'heightRoughness').delta < -1.8)
  assert.throws(() => bake(a, b.bundle.digest))
  const wrongExtent = { ...edited, samples: { ...edited.samples, extentM: [0.1, 0.1] } }
  await assert.rejects(compare(ref, wrongExtent))
})
test('a new process accepts the skill bundle and a pinned digest', () => {
  const cli = (...args) =>
    execFileSync(
      process.execPath,
      ['--import', 'tsx', 'skills/everlight/scripts/texture.mjs', ...args],
      { encoding: 'utf8' },
    )
  const dir = mkdtempSync(join(tmpdir(), 'texture-'))
  try {
    const data = cli('bundle')
    const file = join(dir, 'material.json')
    writeFileSync(file, data)
    const features = JSON.parse(cli('inspect', file, JSON.parse(data).bundle.digest))
    assert.equal(features.roughnessLuma.state, 'ok')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
