import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import test from 'node:test'
import { compile, execute, geometry } from '../../../packages/engine/src/operation'
import { EngineFault } from '../../../packages/engine/src/result'
import { assemble, type Pickup } from './assembly'
import { Press } from './forming'
import { controls as sliders, defaults, edit, layout, presets, read } from './parameters'
import { wheels } from './running-gear'
import { describeTyre, formTyre, tyrePlan, tyreInputs } from './tyre-operation'

// assemble() also emits the load bed. Everything else here belongs to the wheel.
const wheelParts = (p: Pickup) => p.artifact.instances.filter((part) => part.id !== 'deck')
const controls = ['tire', 'tread', 'rim'] as const
const cases = [
  ...presets,
  ...controls.flatMap((key) => [
    { name: key + ' min', values: edit(defaults, key, 0) },
    { name: key + ' max', values: edit(defaults, key, 9999) },
  ]),
]

// Captured from production assemble([wheels]) at 4e65668e, before switching
// the tyre to the saved plan. Columns are detailed and interactive geometry.
const baseline = [
  ['Nz9EbO_pZBDWsvmDW4i-99yzX_vER3J8Fz4vj68_OGo', 'Jsyoq53BVY7O8il9lrWQ0rEcVJ4JlXifJj1t69RnyiI'], // double cab
  ['qznVkSssaqdOOEl18R_frJPybGiwN8JXGtyrCBP3ACQ', 'hhc_UJYEBoCVKhJ0ZycLcS7V-Ua00Ride9MMq8Y7Cj0'], // long bed
  ['6-SV_gIrcYkFbcL8auF3wtLAK2YaS0CMfvo-SG5ptLo', 'FCnfbjEdVf3pFELROW2BUu7YDAy-0ATog1I6VwP9gmw'], // off-road
  ['ZB67HKBJ49H23Cxdwj-cCGO9WDfcdwaOKMyAItan3OY', 'J2c5k9Nz9SAy7LKKpYxQ5_aDIdJt-KMLGmjDu4eKPWk'], // tire min
  ['B5Y1K-qHxP92bEAztxSRW0Hwe8Dcz0fXNqFXT-ZkeRk', 'T0kkDGsuVCyTBct185ziFWJ-buqq7CYB4VuAoeRIuIY'], // tire max
  ['hBUuz0kBiTpf3AquvCQCl4suTMOQV16lBzHa1u5Tv2U', '9F3jIrKL4r0jO5Zto05BnqiMg-UGVbE_M22fRc4_ANU'], // tread min
  ['kMCoAds9wk7kJeAUQ-rLszg_1vQxv2HnHq5UQEPqNug', 'mVaXUi2at_n4Ip4sNZmeggYc6rpEAi8B2foAWV3H6CQ'], // tread max
  ['NrXx2OzlrmBXiAO_ceSZ9E_bspvIxTsftKmZ8BMxaRA', 'uLYgtS3tEyYJy-s8lC6LxKCvvsP4_Kt85tVocuh1R2o'], // rim min
  ['FooczWQ2hTPGV1Eln8_ZqcKT-5sv7QhW9lEA77_N_t8', 'yqomohiP1z5KI-NDwS23FlqP7MgkMfw-kNDhWvzXNqk'], // rim max
] as const

function fingerprint(pickup: Pickup) {
  const parts = wheelParts(pickup)
  const meshes = [...new Set(parts.map((part) => part.mesh))]
  assert.equal(parts.length, 32)
  assert.equal(meshes.length, 8)
  const hash = createHash('sha256')
  // Hash the complete instance order and references. A buffer used at all four
  // axle sites is read once, including its selectable vertex and face keys.
  hash.update(
    JSON.stringify(
      parts.map(({ id, part, material, matrix, tint, mesh }) => [
        id,
        part,
        material,
        matrix,
        tint,
        meshes.indexOf(mesh),
      ]),
    ),
  )
  for (const mesh of meshes) {
    hash.update(JSON.stringify([mesh.id, mesh.vertices, mesh.faces]))
    for (const key of ['positions', 'normals', 'indices', 'uvs', 'tangents', 'colors'] as const) {
      const buffer = mesh[key]
      hash.update(JSON.stringify([key, buffer?.constructor.name, buffer?.byteLength]))
      if (buffer) hash.update(Buffer.from(buffer.buffer, buffer.byteOffset, buffer.byteLength))
    }
  }
  return hash.digest('base64url')
}

test('the exported tyre plan reloads without a custom algebra or a render device', () => {
  const { radius, tread, rimRadius } = layout(defaults)
  const dimensions = { radius, tread, rimRadius }
  const description = describeTyre(dimensions)
  assert.deepEqual(
    [
      description.carcass.length,
      description.ribs.length,
      description.blocks.length,
      description.marks.length,
    ],
    [14, 4, 392, 60],
  )
  const saved = read(compile(JSON.parse(JSON.stringify(tyrePlan.document)), { inputs: tyreInputs }))
  assert.deepEqual(read(execute(saved, { inputs: { dimensions } })), description)
})

test('the production wheel enforces the tyre plan input contract before emitting any geometry', () => {
  // Both dimensions are legal separately, but together leave too little sidewall.
  const invalid = { ...layout(defaults), radius: 370, rimRadius: 22 * 12.7 }
  const error = (cause: unknown) => {
    assert.ok(cause instanceof EngineFault)
    assert.equal(cause.data.code, 'schema.invalid')
    assert.deepEqual(cause.path, ['inputs', 'dimensions'])
    return true
  }
  assert.throws(() => describeTyre(invalid), error)
  const press = new Press()
  assert.throws(() => wheels.build(press, invalid), error)
  assert.equal(press.bake('wheel').size, 0)
})

test('both shoulders reach the rolling radius at every diameter and width step', () => {
  const { tire, tread } = sliders
  const { rimRadius } = layout(defaults)
  for (let diameter = tire.min; diameter <= tire.max; diameter += tire.step) {
    for (let width = tread.min; width <= tread.max; width += tread.step) {
      const radius = diameter / 2
      const { blocks } = describeTyre({ radius, tread: width, rimRadius })
      // Project the two tilted shoulders at the top of each wheel independently
      // of the plan's bounding-box query. The yaw rotates around the radial axis.
      for (const block of [blocks[0], blocks[3]]) {
        const [w, h] = block.size
        const roll = block.turn[2]
        const reach = (w * Math.abs(Math.sin(roll)) + h * Math.cos(roll)) / 2
        assert.ok(Math.abs(block.at[1] + reach - radius) < 1e-9, diameter + ' × ' + width)
      }
    }
  }
})

test('the casing and the four raised rings each revolve into a closed, oriented solid', () => {
  // Run the expensive topology check off the interactive edit path. Use the
  // same metre units, segment counts and sharp-edge threshold as Press.spin.
  for (const { values } of presets) {
    const { carcass, ribs } = describeTyre(layout(values))
    for (const [i, profile] of [carcass, ...ribs].entries()) {
      const metres = profile.map(([r, x]) => [r / 1000, x / 1000])
      const shape = geometry.revolve(metres, i === 0 ? 96 : 80, true, 0.8)
      const report = read(execute(read(compile(geometry.validate(shape))), {}))
      assert.ok(report.valid && report.closed && report.manifold, JSON.stringify(report))
      assert.equal(report.selfIntersection, false)
    }
  }
})

test('452 rectangular placements reuse six blanks before baking two tyre layers', () => {
  class Trace extends Press {
    readonly parts: Parameters<Press['add']>[1][] = []
    override add(...args: Parameters<Press['add']>) {
      this.parts.push(args[1])
      super.add(...args)
    }
  }
  for (const preview of [false, true]) {
    const press = new Trace(preview)
    formTyre(press, layout(defaults))
    const blocks = press.parts.filter((m) => m.id === 'block')
    assert.equal(blocks.length, 392 + 60)
    assert.equal(new Set(blocks).size, 6)
    assert.equal(new Set(press.parts).size, 11)
    assert.deepEqual([...press.bake('wheel').keys()], ['rubber', 'tread'])
  }
})

test('production tyres and rims match the original wheel buffers and placements across 20 cases', (t) => {
  const study = assemble([wheels])
  t.after(study.dispose)
  assert.equal(cases.length, baseline.length)
  for (const preview of [false, true]) {
    const level = preview ? 'preview' : 'detail'
    for (const [i, { name, values }] of cases.entries()) {
      const actual = fingerprint(study.evaluate(values, preview))
      assert.equal(actual, baseline[i][preview ? 1 : 0], level + ' ' + name)
    }
    assert.equal(
      fingerprint(study.evaluate(defaults, preview)),
      baseline[0][preview ? 1 : 0],
      level + ' reset',
    )
  }
})

test('bed edits only reposition the rear pair, while each tyre driver rebuilds geometry at both detail levels', (t) => {
  const study = assemble([wheels])
  t.after(study.dispose)
  for (const preview of [false, true]) {
    const a = study.evaluate(defaults, preview)
    const b = study.evaluate(edit(defaults, 'bedLength', 2080), preview)
    assert.deepEqual(b.rebuilt, [])
    assert.ok(b.artifact.revision > a.artifact.revision)
    for (const part of wheelParts(a)) {
      const after = wheelParts(b).find((i) => i.id === part.id)!
      assert.equal(after.mesh, part.mesh)
      assert.deepEqual(after.matrix.slice(0, 11), part.matrix.slice(0, 11))
      const delta = after.matrix[11] - part.matrix[11]
      assert.ok(Math.abs(delta - (part.id.includes('Rear') ? 0.5 : 0)) < 1e-6)
    }
    for (const key of controls) {
      const before = study.evaluate(defaults, preview)
      const after = study.evaluate(edit(defaults, key, 9999), preview)
      assert.deepEqual(after.rebuilt, ['wheel'])
      for (const material of ['rubber', 'tread', 'alloy']) {
        const prior = wheelParts(before).find((part) => part.material === material)!.mesh
        const next = wheelParts(after).find((part) => part.material === material)!.mesh
        assert.equal(next.vertices, prior.vertices)
        assert.equal(next.faces, prior.faces)
        if (material === 'alloy' && key === 'tire') {
          assert.deepEqual(next.positions, prior.positions)
        } else {
          assert.notEqual(next, prior)
          assert.notDeepEqual(next.positions, prior.positions)
        }
      }
    }
  }
})
