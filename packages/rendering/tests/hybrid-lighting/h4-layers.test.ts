import assert from 'node:assert/strict'
import test from 'node:test'
import { render } from '../../src/index'
import { createRecordingDevice, recordingCapabilities } from '../../src/device/recording'
import { createRenderer } from '../../src/host'
import { freezeFrame } from '../../src/offline/frame'
import { layers, readLayers, readConfidence } from '../../src/lighting/layers'
import { compose, direct, progressive } from '../../src/lighting/policy'
import { projector } from '../../src/lighting/project'
import * as room from '../gpu/lighting.world'

function observation(hybrid: boolean) {
  return render.define('observation', hybrid ? progressive() : direct(), layers({ hybrid }))
}

for (const compute of [false, true])
  for (const hybrid of [false, true]) {
    test(
      'H4 linear snapshots retain E before light and total before post, hybrid=' +
        hybrid +
        ' compute=' +
        compute,
      async () => {
        const device = createRecordingDevice({ compute })
        const rig = projector()
        const renderer = createRenderer({ device, modules: rig.modules })
        try {
          const frame = freezeFrame(
            {
              document: room.lit('room'),
              world: room.sphereWorld(),
              camera: room.sphereCamera,
              size: [1920, 1080],
            },
            { time: 7.68, sky: { horizon: [100, 100, 100], zenith: [150, 150, 150] } },
          )
          const policy = render.parse(render.serialize(observation(hybrid)))
          const { scene } = rig.project(frame, policy)
          const view = await renderer.view({ id: 'layers', ...scene })
          const steps = view.plan.passes.map((p) => p.pass.id)
          const before = (first: string, last: string) =>
            assert.ok(
              steps.includes(first) && steps.indexOf(first) < steps.indexOf(last),
              first + ' before ' + last,
            )
          before('geometry.emission', 'lighting.layerEmission')
          before('lighting.layerEmission', 'lighting.ambient')
          before('sky.background', 'lighting.layerTotal')
          if (hybrid) {
            before('lighting.layerIndirect', 'lighting.hitPublish')
            before('lighting.layerIndirect', 'lighting.publish')
            const hit = view.plan.passes.find((p) => p.pass.id === 'lighting.hitPartial')
            assert.ok(hit?.pass.type === 'image')
            assert.doesNotMatch(JSON.stringify(hit.pass.program), /sky_radiance/)
          } else assert.ok(!steps.includes('lighting.hitPublish'))
          let observed = 0
          for (let frame = 0; frame < (hybrid ? 13 : 1); frame++) {
            view.render({ time: 7.68, delta: 1 / 60 })
            await rig.controller.done()
            const ran = view
              .inspect()
              .passes.filter((p) => p.state === 'ran')
              .map((p) => p.pass)
            assert.ok(ran.includes('lighting.layerTotal'))
            assert.equal(ran.includes('lighting.hitPublish'), ran.includes('lighting.publish'))
            if (ran.includes('lighting.hitPublish')) observed++
          }
          assert.equal(observed, hybrid ? 1 : 0)
          const capture = await view.capture('lighting.layerTotal')
          assert.deepEqual([capture.width, capture.height, capture.channels], [1920, 1080, 4])
          const region = { x: 1919, y: 1079, width: 1, height: 1 }
          const sample = await readLayers(view, region)
          const mask = await readConfidence(view, region)
          assert.deepEqual([sample.total.length, mask.width, mask.height], [3, 1, 1])
          assert.deepEqual([...mask.row], [-1])
          assert.equal(
            view.plan.resources.some(({ resource }) => resource.id === 'lighting.layerSource'),
            hybrid,
          )
          view.dispose()
        } finally {
          rig.dispose()
          renderer.dispose()
          device.dispose()
        }
      },
    )
  }

function samples(hybrid: boolean) {
  const plan = render.compile(compose(room.lit('lab'), observation(hybrid)), recordingCapabilities)
  const images: Record<string, number[]> = {
    'lighting.layerEmission': [2, 1, 0, 1, 0, 0, 0, 0],
    'lighting.layerTotal': [8, 5, 4, 1, 10, 11, 12, 0],
    'lighting.layerIndirect': [2, 3, 1, 0.875, 0, 0, 0, 0],
    'lighting.layerSource': [32, 0.625, 0, 1, 0, 0, 0, 1],
  }
  return {
    plan,
    capture: async (id: string) => ({
      width: 2,
      height: 1,
      channels: 4,
      data: new Float32Array(images[id]),
    }),
  }
}

test('H4 visible sky and emissive radiance are E, open sky on a surface is included in D', async () => {
  const a = await readLayers(samples(false))
  assert.deepEqual([...a.indirect], [0, 0, 0, 0, 0, 0])
  assert.deepEqual([...a.direct], [6, 4, 4, 0, 0, 0])
  const b = await readLayers(samples(true))
  assert.deepEqual([...b.emission], [2, 1, 0, 10, 11, 12])
  assert.deepEqual([...b.indirect], [2, 3, 1, 0, 0, 0])
  assert.deepEqual([...b.direct], [4, 1, 3, 0, 0, 0])
  assert.deepEqual([...b.total], [8, 5, 4, 10, 11, 12])
  const masks = await readConfidence(samples(true))
  assert.deepEqual([...masks.confidence], [0.875, 0])
  assert.deepEqual([...masks.surface], [1, 0])
  assert.deepEqual([...masks.row], [31, -1])
  assert.deepEqual([...masks.weight], [0.625, 0])
})

test('H4 forwards the top-left pixel region for every requested layer and reports one contributing row', async () => {
  for (const hybrid of [true, false]) {
    const source = samples(hybrid)
    const region = { x: 18, y: 23, width: 1, height: 1 }
    const calls: string[] = []
    const view = {
      plan: source.plan,
      capture: async (id: string, options?: { region?: typeof region }) => {
        calls.push(id)
        assert.deepEqual(options?.region, region)
        const image = await source.capture(id)
        return { ...image, width: 1, data: image.data.slice(0, 4) }
      },
    }
    const result = await readLayers(view, region)
    const masks = await readConfidence(view, region)
    assert.equal(calls.length, hybrid ? 6 : 3)
    assert.deepEqual([...result.total], [8, 5, 4])
    assert.deepEqual([...masks.row], [hybrid ? 31 : -1])
    assert.deepEqual([...masks.weight], [hybrid ? 0.625 : 0])
    await assert.rejects(readLayers(view, { ...region, x: -1 }), /pixel region/)
    await assert.rejects(readConfidence(view, { ...region, width: 0 }), /pixel region/)
    await assert.rejects(readLayers(source, region), /did not match/)
  }
})

test('H4 refuses an undeclared supplier, missing verification feature or corrupt readback', async () => {
  const view = samples(true)
  const base = compose(room.lit('lab'), progressive())
  await assert.rejects(
    readLayers({ ...view, plan: render.compile(base, recordingCapabilities) }),
    /Attach/,
  )
  const wrong = render.define('wrong', base, layers({ hybrid: false }))
  await assert.rejects(
    readLayers({ ...view, plan: render.compile(wrong, recordingCapabilities) }),
    /provider/,
  )
  await assert.rejects(
    readLayers({ ...view, capture: async (id) => ({ ...(await view.capture(id)), channels: 3 }) }),
    /RGBA/,
  )
  const bad = {
    ...view,
    capture: async (id: string) => {
      const result = await view.capture(id)
      result.data.fill(NaN)
      return result
    },
  }
  await assert.rejects(readLayers(bad), /Invalid surface mask/)
  await assert.rejects(readConfidence(bad), /Invalid/)
  await assert.rejects(
    readConfidence({
      ...view,
      capture: async (id) => {
        const result = await view.capture(id)
        if (id === 'lighting.layerSource') result.data[0] = 33
        return result
      },
    }),
    /source row/,
  )
  await assert.rejects(
    readLayers({
      ...view,
      capture: async (id: string) => {
        const result = await view.capture(id)
        result.data[0] = NaN
        return result
      },
    }),
    /Non-finite/,
  )
})

test('H4 very small emission cannot create a negative direct residual on a dark wall', async () => {
  const view = samples(true)
  const fixture = {
    ...view,
    capture: async (id: string) => {
      const result = await view.capture(id)
      // Each input is exactly representable. The difference of total and
      // emission is just below a value representable as f32.
      if (id === 'lighting.layerTotal') result.data.set([2, 2, 2])
      if (id === 'lighting.layerEmission') result.data.set([2 ** -25, 2 ** -25, 2 ** -25])
      if (id === 'lighting.layerIndirect') result.data.set([2, 1, 0])
      return result
    },
  }
  const { direct, indirect } = await readLayers(fixture)
  assert.ok(2 - 2 ** -25 - Math.fround(2 - 2 ** -25) < 0)
  assert.deepEqual([...direct.slice(0, 3)], [0, 1, 2])
  assert.deepEqual([...indirect.slice(0, 3)], [2, 1, 0])
  const probe = await readLayers({
    ...fixture,
    capture: async (id: string) => {
      // The largest negative residual in a native FHD capture.
      const result = await fixture.capture(id)
      if (id === 'lighting.layerTotal') result.data[0] = 4.015625
      if (id === 'lighting.layerEmission') result.data[0] = 0.00006127357482910156
      if (id === 'lighting.layerIndirect') result.data[0] = 4.01556396484375
      return result
    },
  })
  assert.equal(probe.direct[0], 0)
  assert.equal(probe.indirect[0], 4.01556396484375)
  await assert.rejects(
    readLayers({
      ...fixture,
      capture: async (id: string) => {
        const result = await fixture.capture(id)
        if (id === 'lighting.layerIndirect') result.data[0] = -(2 ** -24)
        return result
      },
    }),
    /Negative linear/,
  )
})
