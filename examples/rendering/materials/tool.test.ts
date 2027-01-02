import assert from 'node:assert/strict'
import test from 'node:test'
import {
  compareMaterial,
  finishOptions,
  materialSamples,
  type MaterialToolReport,
  type MaterialToolRequest,
} from '@everlight/rendering/material'
import { familySource, materialFamilies } from '../../../libraries/materials/recipes'
import { materialTool } from './tool'

async function run(request: MaterialToolRequest) {
  const result = await materialTool(request)
  if (!result.ok) assert.fail(JSON.stringify(result.error))
  return result.value
}

function samples(bake: MaterialToolReport) {
  const { preview, extentM, planes } = bake
  assert.ok(preview && planes && planes.length === 4)
  assert.ok(Array.isArray(extentM) && extentM.length === 2)
  const { width, height } = preview
  const data = planes.map((plane) => {
    assert.ok(plane instanceof Float32Array && plane.length === width * height * 4)
    return plane
  })
  return materialSamples({ x: 0, y: 0, width, height, planes: data }, [extentM[0], extentM[1]])
}

// A shared color operation stays observable even when the grid filters out the seeded grain.
function tinted(family: (typeof materialFamilies)[number]) {
  const source = familySource(family)
  const [room, finish] = source.program.compose
  const options = finishOptions.parse(finish.options)
  options.body.compose.push({ use: 'tint@1', options: { as: 'grade', from: options.out, gain: 1 } })
  options.out = { ref: 'grade' }
  return { ...source, program: { ...source.program, compose: [room, { ...finish, options }] } }
}

for (const finish of materialFamilies)
  test(`T17 · ${finish} compares and replays the edited finish through the project library`, async () => {
    const original = { source: tinted(finish), finish, call: ['grade'], resolution: 16 }
    const first = await run({ ...original, action: 'bake' })
    const reference = samples(first)
    const edit = await run({
      ...original,
      action: 'edit',
      expectedDigest: first.digest,
      field: 'gain',
      value: 0.5,
    })
    assert.equal(edit.previousDigest, first.digest)
    assert.notEqual(edit.digest, first.digest)
    assert.deepEqual(original.source, tinted(finish))
    const current = { ...original, source: edit.source, expectedDigest: edit.digest }
    const stale = await materialTool({ ...current, action: 'render', expectedDigest: first.digest })
    assert.ok(!stale.ok)
    assert.equal(stale.error.code, 'render.material.stale')

    const view = await run({ ...current, action: 'render' })
    const baked = await run({ ...current, action: 'bake' })
    const candidate = samples(baked)
    assert.deepEqual(view.preview, baked.preview)
    assert.notDeepEqual(view.preview, first.preview)
    assert.deepEqual(candidate.normal, reference.normal)
    assert.deepEqual(candidate.heightM, reference.heightM)
    assert.deepEqual(candidate.roughness, reference.roughness)
    assert.deepEqual(candidate.metallic, reference.metallic)
    assert.deepEqual(
      candidate.color,
      Float32Array.from(reference.color, (x) => x * 0.5),
    )

    // Synthetic map comparisons exercise the pipeline without claiming measured lighting quality.
    const expected = compareMaterial(reference, candidate)
    assert.ok(expected.diagnostics.colorQ! > 0)
    assert.equal(expected.emss, null)
    assert.equal(expected.status, 'incomplete')
    assert.ok(expected.reasons.includes('capture.missing'))
    const comparison = await run({ ...current, action: 'benchmark', reference })
    assert.deepEqual(comparison.report, expected)

    const exported = await run({ ...current, action: 'export', format: 'json' })
    assert.ok(exported.bytes)
    const saved = { ...current, source: new TextDecoder().decode(exported.bytes) }
    const replay = await run({ ...saved, action: 'bake' })
    assert.equal(replay.digest, edit.digest)
    assert.deepEqual(replay.preview, view.preview)
    assert.deepEqual(replay.planes, baked.planes)
    const repeated = await run({ ...saved, action: 'benchmark', reference })
    assert.deepEqual(repeated.report, comparison.report)
    const profile = await run({ ...saved, action: 'profile' })
    assert.equal(
      profile.memoryBytes,
      baked.planes!.reduce((n, p) => n + p.length * 4, 0),
    )
    assert.ok(typeof profile.cpuMs === 'number' && Number.isFinite(profile.cpuMs) && profile.cpuMs >= 0)
    assert.equal(profile.gpuMs, null)
  })

test('The same damage function drives plaster and coated steel in separate finish scopes', async () => {
  const { default: source } = await import('../../../libraries/materials/peeling.source.json', { with: { type: 'json' } })
  const wall = { source, finish: 'concrete', resolution: 32, call: ['damage'], action: 'bake' } as const
  const metal = { ...wall, finish: 'steel' }
  const before = await run(wall),
    steel = await run(metal)
  const edit = await run({
    ...wall,
    action: 'edit',
    field: 'amount',
    value: 0,
    expectedDigest: before.digest,
  })
  const after = await run({ ...wall, source: edit.source })
  const unpeeled = await run({ ...wall, source: familySource('concrete'), call: ['base'] })
  assert.notDeepEqual(before.planes?.[2], after.planes?.[2])
  assert.deepEqual(after.planes, unpeeled.planes)
  assert.deepEqual((await run({ ...metal, source: edit.source })).planes, steel.planes)
  const metalness = Array.from(steel.planes![1]).filter((_, i) => i % 4 === 1)
  assert.ok(metalness.some((x) => x > 0.5) && metalness.some((x) => x < 0.1))
})
