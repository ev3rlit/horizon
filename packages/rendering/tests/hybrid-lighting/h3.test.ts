import assert from 'node:assert/strict'
import { test } from 'node:test'
import { render } from '../../src/index'
import { run, setup, uniformsOf } from '../host-kit'
import scene, { cases } from './projection.scene'
import distance from './projection-distance.scene'
import * as lighting from '../../src/lighting/policy'
const doc = scene.document
for (const compute of [false, true]) {
  test('H3 publishes only the requested atlas row, compute=' + compute, async () => {
    let enabled = 0,
      row = 8
    const { view, renderer, work, device } = setup({
      recording: { compute },
      modules: [
        {
          id: 'fixture',
          inputs: {
            'lighting.empty': () => 0,
            'lighting.project': () => enabled,
            'lighting.row': () => [0, row, 105, 1],
            'lighting.index': () => row,
          },
        },
      ],
    })
    try {
      const current = await view({ document: render.parse(render.serialize(doc)) })
      run(current)
      assert.equal(work('lighting.partial').length, 0)
      assert.equal(work('lighting.publish').length, 0)
      assert.equal(work('lighting.hitPublish').length, 0)
      enabled = 1
      run(current, 1, 1)
      row = 19
      run(current, 1, 2)
      for (const label of ['lighting.partial', 'lighting.reduce']) {
        assert.deepEqual(
          work(label).map((item) => item.kind),
          Array(2).fill(compute ? 'compute' : 'raster'),
        )
      }
      const jobs = work('lighting.publish')
      assert.equal(jobs.length, 2)
      assert.deepEqual(
        work('lighting.hitPublish').map((job) => uniformsOf(job).cell_index[0]),
        [8, 19],
      )
      for (const [i, y] of [8, 19].entries()) {
        const job = jobs[i]
        assert.ok(job.kind === 'raster')
        assert.deepEqual(job.viewport, { x: 0, y, width: 105, height: 1 })
        assert.equal(uniformsOf(job).cell_index[0], y)
        if (i === 1) assert.equal(job.colors[0].load, 'load')
      }
      assert.equal(work('fixture.read').length, 3)
    } finally {
      renderer.dispose()
    }
    assert.equal(device.live.length, 0)
  })
}

const near = (actual: number, expected: number, tolerance: number) =>
  assert.ok(
    Number.isFinite(actual) && Math.abs(actual - expected) <= tolerance,
    'expected ' + expected + ' ± ' + tolerance + ', found ' + actual,
  )

// Integrate the analytic 3-band zonal convolution at each direction. This reference
// uses an exact cubemap solid angle and no coefficient packing or shader code.
function oracle(cosine: number) {
  return 0.25 + 0.5 * cosine + (5 / 32) * (3 * cosine * cosine - 1)
}
function integrate() {
  let solidAngle = 0,
    above = 0,
    side = 0,
    impulse = 0
  const corner = (u: number, v: number) => Math.atan2(u * v, Math.hypot(u, v, 1))
  for (let y = 0; y < 16; y++)
    for (let x = 0; x < 16; x++) {
      const a = x / 8 - 1,
        b = y / 8 - 1
      const w = corner(a + 0.125, b + 0.125) + corner(a, b) - corner(a + 0.125, b) - corner(a, b + 0.125)
      const u = a + 0.0625,
        v = b + 0.0625
      const length = Math.hypot(1, u, v)
      const vertical = [-v, -v, 1, -1, -v, -v]
      const horizontal = [1, -1, u, u, u, -u]
      solidAngle += 6 * w
      for (const d of vertical) above += oracle(d / length) * w
      for (const d of horizontal) side += oracle(d / length) * w
      if (Math.abs(u) < 0.1 && Math.abs(v) < 0.1) impulse += oracle(1 / length) / 4
    }
  return { solidAngle, above, side, impulse }
}
test('H3 reference integrates 4π steradians and applies each cosine band once', () => {
  const { solidAngle, above, side, impulse } = integrate()
  near(solidAngle, 4 * Math.PI, 1e-10)
  near(above, Math.PI, 1e-10)
  near(side, Math.PI, 1e-10)
  near(impulse, 1.0625, 0.02)
  assert.deepEqual([1, 0, -1].map(oracle), [1.0625, 0.09375, 0.0625])
})
test('H3 high dynamic range storage can recover saturated-band values without clipping', () => {
  const max = 65504 * 2 * Math.PI * Math.sqrt(Math.PI)
  assert.ok(max > 65504 && max / 16 < 60000)
})
test('H3 complete measurement fixture runs through the engine on both recording profiles', async () => {
  for (const compute of [false, true]) {
    const { view, renderer, work } = setup({ recording: { compute }, modules: scene.modules })
    try {
      const current = await view({
        document: doc,
        world: scene.world,
        camera: scene.camera,
        size: scene.size,
      })
      run(current, cases.length + 1)
      assert.equal(work('lighting.publish').length, cases.length)
      assert.equal(work('lighting.hitPublish').length, cases.length)
      assert.equal(work('fixture.read').length, cases.length + 1)
      assert.deepEqual(
        work('lighting.publish').map((job) => uniformsOf(job).cell_index[0]),
        cases.map((_, i) => i),
      )
    } finally {
      renderer.dispose()
    }
  }
})

test('H3 an override changes only the visibility provider and restores it on both routes', async () => {
  const original = render.parse(render.serialize(doc))
  const replacement = render.parse(render.serialize(distance.document))
  const retained = (document: typeof doc) =>
    document.features.filter((f) => f.id !== lighting.visibility.id)
  assert.deepEqual(retained(replacement), retained(original))
  assert.notDeepEqual(replacement.features, original.features)
  const restored = render.define(doc.id, replacement, render.override(lighting.visibility()))
  // The edit provenance is intentionally different after two overrides.
  assert.deepEqual(render.parse(render.serialize(restored)).features, original.features)
  for (const compute of [false, true]) {
    const { view, renderer, work } = setup({ recording: { compute }, modules: scene.modules })
    try {
      const current = await view({ ...scene })
      const providers = () => current.plan.modules.filter((m) => m.fills === 'lighting.support')
      const initial = providers()
      assert.equal(initial.length, 1)
      run(current)
      await current.update({ document: replacement })
      run(current, 1, 1)
      assert.equal(providers().length, 1)
      assert.notDeepEqual(providers(), initial)
      await current.update({ document: restored })
      run(current, 1, 2)
      assert.deepEqual(providers(), initial)
      assert.equal(work('fixture.read').length, 3)
    } finally {
      renderer.dispose()
    }
  }
})

const backend = process.env.EVERLIGHT_H3_GPU
if (backend) {
  if (backend !== 'webgpu' && backend !== 'webgl2') throw new Error('Choose one H3 backend')
  test('H3 ' + backend + ' true projection and receiver physics', { timeout: 165000 }, async () => {
    const { capture, texel } = await import('../gpu/lighting.kit')
    const [picture, atlas, hitAtlas] = await capture(
      '../hybrid-lighting/projection',
      backend,
      ['fixture.result', 'lighting.atlas', 'lighting.hitAtlas'],
      cases.length + 1,
    )
    type Case = (typeof cases)[number]
    const [distancePicture, distanceAtlas] = await capture(
      '../hybrid-lighting/projection-distance',
      backend,
      ['fixture.result', 'lighting.atlas'],
      cases.length + 1,
    )
    const distanceAt = (name: Case, x = 0) => texel(distancePicture, x, cases.indexOf(name))
    const at = (name: Case, x = 0) => texel(picture, x, cases.indexOf(name))
    const stats = (name: Case) => texel(atlas, 9 + 4 * 16 + 10, cases.indexOf(name))
    // A constant projection is recovered by coefficient zero times Y₀₀.
    // The same identity gives the spherical mean for two disjoint hemispheres.
    function meanHit(name: Case) {
      const c = texel(hitAtlas, 0, cases.indexOf(name))
      return c.slice(0, 3).map((value) => (value * c[3]) / Math.sqrt(4 * Math.PI))
    }
    for (let i = 0; i < 9; i++) {
      for (const name of ['sky', 'missing', 'invalid'] as const)
        assert.deepEqual(texel(hitAtlas, i, cases.indexOf(name)), [0, 0, 0, 0])
      for (const name of ['open', 'axis', 'hdr'] as const) {
        const full = texel(atlas, i, cases.indexOf(name))
        const hit = texel(hitAtlas, i, cases.indexOf(name))
        for (let c = 0; c < 4; c++) near(hit[c], full[c], 0.002 * Math.max(1, Math.abs(full[c])))
      }
    }
    for (let c = 0; c < 3; c++) {
      near(meanHit('open')[c], Math.PI, 0.02 * Math.PI)
      const surface = ([3, 1, 2][c] * Math.PI) / 2
      const sky = (2 ** c * Math.PI) / 2
      near(meanHit('split')[c], surface, 0.02 * surface)
      near(at('split', 1)[c], surface + sky, 0.02 * (surface + sky))
    }
    const error: number[] = []
    for (const column of [0, 1, 2]) {
      const sky = at('sky', column)
      for (let i = 0; i < 3; i++) {
        const expected = Math.PI * 2 ** i
        error.push(Math.abs(sky[i] - expected) / expected)
        near(sky[i], expected, 0.02 * expected)
      }
      near(at('axis', column)[0], oracle([1, 0, -1][column]), 0.02)
      near(at('hdr', column)[0], 64000 * Math.PI, 0.02 * 64000 * Math.PI)
    }
    assert.deepEqual(stats('sky'), [1, 1, 16, 16])
    assert.deepEqual(stats('open'), [0.75, 0.75 ** 2, 16, 0])
    assert.deepEqual(stats('missing'), [0, 0, 0, 0])
    assert.deepEqual(stats('mixed'), [0.4375, 0.2890625, 16, 0])
    near(at('missing')[3], 0, 0)
    near(at('invalid')[3], 0, 0)
    near(at('mixed')[3], 25 / 26, 0.001)
    near(at('mixed', 3)[3], 0, 0)
    // Neither the raw signal nor the projected visibility statistics can change
    // when the receiver's provider changes.
    for (let row = 0; row < cases.length; row++)
      for (let x = 0; x < 105; x++) assert.deepEqual(texel(distanceAtlas, x, row), texel(atlas, x, row))
    const measure = (sample: typeof at) => {
      const energy = (name: Case) => {
        const [light, , , weight] = sample(name, 2)
        return light * weight
      }
      const open = Math.abs(energy('open') - energy('darkOpen'))
      const wall = Math.abs(energy('wall') - energy('darkWall'))
      near(open, Math.PI, 0.02 * Math.PI)
      assert.ok(wall / open <= 0.05)
      for (let i = 0; i < 96; i++)
        near(sample('coverage', i)[0], ((i * 7 + Math.floor(i / 16)) % 17) / 16, 0)
      near(sample('missing')[3], 0, 0)
      near(sample('invalid')[3], 0, 0)
      return { open, wall, leak: wall / open, mixed: sample('mixed')[3] }
    }
    const moments = measure(at)
    const distanceOnly = measure(distanceAt)
    const { open, wall } = moments
    near(distanceOnly.mixed, 0, 0)
    near(distanceOnly.open, moments.open, 0)
    assert.ok(distanceOnly.leak <= moments.leak)
    near(distanceOnly.mixed, at('mixed', 3)[3], 0)
    console.log(
      JSON.stringify({
        backend,
        visibility: { moments, distance: distanceOnly },
        uniformMaxError: Math.max(...error),
        axis: [0, 1, 2].map((i) => at('axis', i)[0]),
        open,
        wall,
        leak: wall / open,
        bins: 96,
        mixed: at('mixed')[3],
        skyHit: meanHit('sky'),
        surfaceHit: meanHit('open'),
        splitHit: meanHit('split'),
      }),
    )
  })
}
