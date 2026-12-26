import assert from 'node:assert/strict'
import { before, describe, test, type TestContext } from 'node:test'
import { fileURLToPath } from 'node:url'
import type { Backend, Foundation } from './foundation.entry'
import { expected, type Expected } from './foundation.expected'
import { cameraAt, constants, fieldWorld, otherCamera, otherWorld } from './foundation.scene'
import { withGpuPage } from './harness'
import { difference, savePicture, unpack, type Difference, type Picture } from '../../tools/images'

const backends = ['webgpu', 'webgl2'] as const
const results = {} as Record<Backend, Foundation>
const picture = (backend: Backend, name: string) => unpack(results[backend].images[name])
const artifact = (name: string) =>
  fileURLToPath(new URL(`../../../../artifacts/rendering/p0/${name}.png`, import.meta.url))
/** The step whose world and camera most pictures show. */
const last = 29

before(async () => {
  await withGpuPage(
    fileURLToPath(new URL('./foundation.entry.ts', import.meta.url)),
    async (page) => {
      for (const backend of backends)
        results[backend] = await page.evaluate(
          (name) =>
            (globalThis as unknown as { foundation: (name: string) => Promise<Foundation> }).foundation(
              name,
            ),
          backend,
        )
    },
    { allow: /CONTEXT_LOST_WEBGL|context lost/i },
  )
  for (const backend of backends)
    for (const name of Object.keys(results[backend].images)) {
      const raw = /scene\.color|hazeLow/.test(name)
      savePicture(
        artifact(`${backend}-${name.replace(/[ .]/g, '-')}`),
        picture(backend, name),
        (texel) =>
          name.endsWith('scene.depth')
            ? [Math.sqrt(texel[0]) * 3]
            : raw
              ? texel.map((v) => (v / (v + 8000)) ** (1 / 2.2))
              : name.endsWith('gbuffer.motion')
                ? [texel[0] * 100 + 0.5, texel[1] * 100 + 0.5, 0.5]
                : name.endsWith('gbuffer.normal')
                  ? [texel[0] * 0.5 + 0.5, texel[1] * 0.5 + 0.5, texel[2]]
                  : texel,
      )
    }
})

const wanted = (backend: Backend, name: string, size: readonly [number, number] = constants.size) =>
  expected({
    world: fieldWorld(last),
    camera: cameraAt(last),
    before: { world: fieldWorld(last - 1), camera: cameraAt(last - 1) },
    size,
    sky: results[backend].skies[name],
    haze: true,
  })
const colors = ({ width, height, color }: Expected): Picture => ({
  width,
  height,
  channels: 3,
  data: color,
})
const plain = (data: Float32Array, { width, height }: Expected): Picture => ({
  width,
  height,
  channels: data.length / width / height,
  data,
})
/** Limits in steps of 8 bits. The largest difference counts too: haze that leaks around an object
 * changes few pixels, so mean and p99 do not notice it. */
const matches = (found: Difference) =>
  assert.ok(found.mean < 0.4 && found.p99 <= 1 && found.max <= 3, JSON.stringify(found))
const report = (t: TestContext, name: string, value: object) =>
  t.diagnostic(`${name} ${JSON.stringify(value)}`)

for (const backend of backends)
  describe(`the foundation on ${backend}`, () => {
    test('draws what a ray caster on the CPU computes for the same world', (t) => {
      const image = wanted(backend, 'field')
      const inside = (i: number) => !image.edge[i]
      savePicture(artifact(`expected-${backend}`), colors(image))
      const found = difference(picture(backend, 'field'), colors(image), { where: inside })
      const everywhere = difference(picture(backend, 'field'), colors(image))
      report(t, 'away from edges', found)
      report(t, 'everywhere', everywhere)
      assert.ok(found.count > constants.size[0] * constants.size[1] * 3 * 0.75)
      matches(found)
      assert.ok(everywhere.mean < 1)
    })

    test('stores depth, normals and movement that agree with geometry', (t) => {
      const image = wanted(backend, 'field')
      const surface = (i: number) => !image.edge[i] && image.depth[i] > 0
      const depth = picture(backend, 'retained scene.depth')
      const ratio = plain(
        Float32Array.from(depth.data, (value, i) => (surface(i) ? value / image.depth[i] : 1)),
        image,
      )
      const one = plain(new Float32Array(ratio.data.length).fill(1), image)
      const depths = difference(ratio, one, { unit: 1, where: surface })
      const normal = picture(backend, 'retained gbuffer.normal')
      const decoded = new Float32Array(image.normal.length)
      for (let i = 0; i < image.depth.length; i++) {
        const [x, y] = [normal.data[i * 4], normal.data[i * 4 + 1]]
        const z = 1 - Math.abs(x) - Math.abs(y)
        const fold = Math.max(-z, 0)
        const n = [x - fold * (x >= 0 ? 1 : -1), y - fold * (y >= 0 ? 1 : -1), z]
        decoded.set(
          n.map((v) => v / Math.hypot(...n)),
          i * 3,
        )
      }
      const normals = difference(plain(decoded, image), plain(image.normal, image), {
        unit: 1,
        where: surface,
      })
      const motion = picture(backend, 'retained gbuffer.motion')
      const pixels = difference(motion, plain(image.motion, image), {
        channels: 2,
        unit: 1 / constants.size[0],
        where: surface,
      })
      report(t, 'depth, relative', depths)
      report(t, 'normal', normals)
      report(t, 'motion, pixels', pixels)
      assert.ok(depths.p99 < 1e-3)
      assert.ok(normals.p99 < 5e-3)
      assert.ok(pixels.p99 < 0.02)
      // Without this an image of zeros would pass.
      const fastest = image.motion.reduce((most, value) => Math.max(most, Math.abs(value)), 0)
      assert.ok(fastest * constants.size[0] > 1)
    })

    test('never shows an unfinished sky and blends between finished ones', (t) => {
      const { sky } = results[backend]
      const { skyRate, skyParts } = constants
      report(
        t,
        'seconds of the shown sky',
        sky.map(([low]) => Number(low.toFixed(3))),
      )
      sky.forEach(([low, high], step) => {
        assert.ok(high - low < 1e-3, `step ${step} mixes ${low} and ${high}`)
        if (step) assert.ok(low >= sky[step - 1][0] - 1e-3, `step ${step} goes back in time`)
        // One period to compute the next sky and one to blend to it.
        assert.ok(step / 60 - low <= 2 / skyRate + (skyParts + 1) / 60, `step ${step} is late`)
      })
      assert.ok(new Set(sky.map(([low]) => low.toFixed(3))).size > 12)
      const between = sky.filter(([low]) => {
        const tick = low * 60
        return Math.abs(tick - Math.round(tick)) > 0.05
      })
      assert.ok(between.length > 5, 'no frame shows a blend')
    })

    test('forgets history after a cut and keeps persistent storage', () => {
      const { memory } = results[backend]
      assert.deepEqual(
        memory,
        memory.map((_, step) => [step < 20 ? step + 1 : step - 19, step + 1]),
      )
    })

    test('keeps two worlds with their own pipelines apart', (t) => {
      const image = expected({
        world: otherWorld(),
        camera: otherCamera,
        size: [320, constants.size[1]],
        sky: results[backend].skies.other,
        haze: false,
      })
      const other = picture(backend, 'other')
      const found = difference(other, colors(image), { where: (i) => !image.edge[i] })
      report(t, 'second world', found)
      matches(found)
      assert.equal(difference(other, picture(backend, 'alone')).max, 0)
      const { memory, field } = { memory: results[backend].report.other, ...results[backend].report }
      assert.ok(memory.estimatedBytes < field.memory.estimatedBytes)
    })

    test('shows both views side by side on the canvas', () => {
      const canvas = picture(backend, 'canvas')
      const [width, height] = constants.size
      assert.deepEqual([canvas.width, canvas.height], [width + 320, height])
      const crop = (x: number, w: number): Picture => {
        const data = new Float32Array(w * height * 4)
        for (let y = 0; y < height; y++) {
          const from = (y * canvas.width + x) * 4
          data.set(canvas.data.subarray(from, from + w * 4), y * w * 4)
        }
        return { width: w, height, channels: 4, data }
      }
      assert.equal(difference(crop(0, width), picture(backend, 'field')).max, 0)
      assert.equal(difference(crop(width, 320), picture(backend, 'other')).max, 0)
    })

    test('gives the same picture with and without shared storage, and far from the origin', (t) => {
      const image = picture(backend, 'field')
      assert.equal(difference(image, picture(backend, 'retained display.color')).max, 0)
      const chain = picture(backend, 'chain')
      for (const [x, y] of [
        [0, 0],
        [15, 3],
        [7, 15],
      ])
        assert.deepEqual(Array.from(chain.data.subarray((y * 16 + x) * 4, (y * 16 + x) * 4 + 4)), [
          (x + 1) * 10 + 0.5,
          (y + 1) * 10 + 0.5,
          10.5,
          20.5,
        ])
      const far = difference(image, picture(backend, 'far'))
      report(t, '1048 km away', far)
      assert.ok(far.p99 === 0 && far.mean < 0.01)
      const { memory, resources } = results[backend].report.field
      assert.ok(memory.estimatedBytes < memory.withoutSharing)
      assert.ok(resources.some((item) => item.sharedWith.length > 0))
    })

    test('renders at other sizes, scales and levels of a lever', (t) => {
      const measure = (name: string, size?: readonly [number, number]) => {
        const image = wanted(backend, name, size)
        const found = difference(picture(backend, name), colors(image), {
          where: (i) => !image.edge[i],
        })
        report(t, name, found)
        return found
      }
      matches(measure('later'))
      matches(measure('resized', [400, 300]))
      assert.deepEqual(results[backend].canvasSize, [400, 300])
      // A quarter of the haze texels, and then a quarter of all pixels.
      matches(measure('lever'))
      assert.ok(measure('scaled').mean < 2)
      matches(measure('back'))
    })

    test('takes a measurement to the CPU and back into a shader', () => {
      const [now, seen] = results[backend].average
      assert.ok(now > 0.2 && now < 0.9)
      assert.ok(Math.abs(now - seen) < 0.02, `${now} and ${seen}`)
      const { metrics } = results[backend].report.field.timings
      assert.ok(Math.abs(metrics['test.average'] - seen) < 1e-6)
    })

    test('continues on a new device after the old one is lost', (t) => {
      const { loss, live } = results[backend]
      assert.equal(loss.reasons.length, 1)
      assert.ok(loss.replaced)
      const image = wanted(backend, 'recovered')
      const found = difference(picture(backend, 'recovered'), colors(image), {
        where: (i) => !image.edge[i],
      })
      report(t, 'recovered', found)
      matches(found)
      assert.ok(live.textures === 0 && live.buffers === 0, JSON.stringify(live))
    })

    test('reports graph, passes, resources, capabilities, timings and memory as data', (t) => {
      const { graph, passes, resources, capabilities, timings, memory } = results[backend].report.field
      assert.ok(graph.edges.some((edge) => edge.from === 'test.geometry' && edge.to === 'test.shade'))
      const sky = passes.find((item) => item.id === 'test.skyMake')!
      assert.ok(['ran', 'part', 'fresh'].includes(sky.state!))
      assert.equal(sky.cycle, 'test.sky')
      const depth = resources.find((item) => item.id === 'scene.depth')!
      assert.deepEqual(
        [depth.type, depth.format, depth.width, depth.height, depth.lifetime, depth.producer],
        ['texture2d', 'depth32float', 640, 360, 'frame', 'test.geometry'],
      )
      assert.equal(depth.estimatedBytes, 640 * 360 * 4)
      assert.ok(depth.consumers.includes('test.shade') && depth.consumers.includes('test.hazeApply'))
      assert.equal(capabilities.backend, backend)
      assert.ok(capabilities.limits.textureSize >= 2048)
      assert.ok(timings.cpu! > 0 && timings.metrics['render.draw.calls'] > 0)
      assert.equal(timings.metrics['render.draw.instances'], fieldWorld().instances.length)
      assert.ok(memory.estimatedBytes > 0 && memory.features.some((item) => item.id === 'frame'))
      // The GPU can be measured on both backends here, though WebGL gives no times per pass.
      assert.ok(timings.gpu !== null && timings.gpu > 0)
      report(t, 'times', { cpu: timings.cpu, gpu: timings.gpu, passes: timings.passes })
      report(t, 'memory', memory)
    })
  })

test('both backends draw the same pictures', (t) => {
  for (const name of Object.keys(results.webgpu.images)) {
    if (/scene\.|gbuffer|hazeLow/.test(name)) continue
    const found = difference(picture('webgpu', name), picture('webgl2', name))
    report(t, name, found)
    assert.ok(found.mean < 0.1 && found.p99 <= 1, `${name} ${JSON.stringify(found)}`)
  }
})
