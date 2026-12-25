import { browserTest } from './browser.mjs'
import { mkdir, writeFile } from 'node:fs/promises'
import assert from 'node:assert/strict'

// Raster probes for depth ties and jitter. Constant-color geometry avoids
// confusing lighting differences with changes in visibility or coverage.
const output = process.env.OUT ?? 'artifacts/precision'
const width = 384,
  height = 160
const gl = process.env.GL === '1'
await mkdir(output, { recursive: true })
await browserTest(async (browser, url) => {
  const page = await browser.newPage({ viewport: { width, height } })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error' || /GPUValidationError|GL_INVALID|shader error/i.test(m.text()))
      errors.push(m.text().slice(0, 300))
  })
  const report = { browser: browser.version(), width, height, tests: [] }
  // A fresh device for each depth convention keeps the default renderer intact.
  for (const reverse of [false, true]) {
    await page.goto(url + '/examples/studio/tests/bench.html?reverse=' + reverse)
    const data = await page.evaluate(
      async ({ gl, reverse, width, height }) => {
        // Native ESM evaluated from Playwright needs Vite to resolve bare specifiers.
        const api = await import('/examples/studio/tests/precision-scene.js')
        const { clipping, originAxis } = await import('/packages/engine/src/policy.ts')
        const { diagnostics } = await import('/src/three/diagnostics.ts')
        const canvas = document.querySelector('canvas')
        const gpu = new api.WebGPURenderer({
          canvas,
          forceWebGL: gl,
          antialias: true,
          reversedDepthBuffer: reverse,
        })
        await gpu.init()
        gpu.setSize(width, height, false)
        const device = diagnostics(gpu, gl)
        const reversed = gpu.reversedDepthBuffer
        if (reverse && !reversed) {
          await gpu.dispose()
          return { device, reversed, skipped: 'unsupported' }
        }
        const scene = new api.Scene()
        const camera = new api.PerspectiveCamera(50, width / height, clipping.near, clipping.far)
        const image = document.createElement('canvas')
        image.width = width
        image.height = height
        const ctx = image.getContext('2d', { willReadFrequently: true })
        // The WebGPU canvas may clear to transparent. Source-over would
        // accumulate prior marker positions into the centroid measurement.
        ctx.globalCompositeOperation = 'copy'
        gpu.setClearColor(0, 1)
        const pixels = () => {
          gpu.render(scene, camera)
          ctx.drawImage(canvas, 0, 0)
          return ctx.getImageData(0, height / 2, width, 1).data
        }
        const plane = new api.PlaneGeometry()
        const green = new api.MeshBasicNodeMaterial({ color: 0x00ff00, toneMapped: false })
        const red = new api.MeshBasicNodeMaterial({ color: 0xff0000, toneMapped: false })
        const front = new api.Mesh(plane, green),
          back = new api.Mesh(plane, red)
        // Draw green first, red last with LessEqual. A red center means the
        // depth values tied or inverted. An equal-depth control must be red.
        front.renderOrder = -2
        back.renderOrder = -1
        scene.add(front, back)
        const gaps = [0, 0.001, 0.003, 0.01, 0.03, 0.1, 0.3, 1, 3, 10, 30, 100, 300, 1000]
        const depths = []
        for (const d of [10, 100, 1000, 5000, 10000, 30000, 50000]) {
          const visible = []
          front.position.z = -d
          front.scale.setScalar(0.3 * d)
          back.scale.copy(front.scale)
          for (const gap of gaps) {
            back.position.z = -d - gap
            const row = pixels()
            const [r, g] = row.slice(width * 2, width * 2 + 2)
            if (Math.max(r, g) < 128) throw Error('Unexpected center pixel ' + r + ',' + g)
            visible.push(g > r)
          }
          // Approximation near z for a uniformly quantized ordinary D24 buffer.
          const { near, far } = clipping
          const d24 = (d * d * (far - near)) / (far * near * (2 ** 24 - 1))
          depths.push({
            distance: d,
            d24,
            visible,
            first: gaps[visible.indexOf(true)] ?? null,
            stableFrom: gaps[visible.lastIndexOf(false) + 1] ?? null,
          })
        }
        scene.clear()
        const jitter = []
        if (!reverse) {
          // A narrow field of view and 1 mm lateral increments expose the loss
          // of precision in a float32 instance matrix far from the origin.
          camera.fov = 10
          camera.updateProjectionMatrix()
          const distance = 1.5
          const pxPerMetre = height / (2 * Math.tan((Math.PI * camera.fov) / 360) * distance)
          const marker = new api.InstancedMesh(plane, green, 1)
          scene.add(marker)
          for (const mode of ['world', 'parent', 'relative', 'engine'])
            for (const offset of [0, 16000, 50000]) {
              const matrix = new api.Matrix4().makeScale(0.038, 0.05, 1)
              // Relative mode subtracts a 256 m cell origin in float64 before
              // uploading either the view or the instance transform.
              const anchor = mode === 'parent'
              const origin =
                mode === 'engine'
                  ? originAxis(offset)
                  : mode === 'relative'
                    ? Math.round(offset / 256) * 256
                    : 0
              marker.position.x = anchor ? offset : 0
              matrix.setPosition(anchor ? 0 : offset - origin, 0, -distance)
              marker.setMatrixAt(0, matrix)
              marker.instanceMatrix.needsUpdate = true
              marker.computeBoundingSphere()
              const samples = []
              for (let mm = -12; mm <= 12; mm++) {
                camera.position.x = offset + mm / 1000 - origin
                const row = pixels()
                let sum = 0,
                  weighted = 0
                for (let i = 0; i < width; i++) {
                  const a = row[i * 4 + 1]
                  sum += a
                  weighted += a * (i + 0.5)
                }
                if (!sum) throw Error('Projected marker not visible')
                const measured = weighted / sum
                const expected = width / 2 - (pxPerMetre * mm) / 1000
                samples.push({ mm, measured, expected, error: measured - expected })
              }
              jitter.push({
                mode,
                offset,
                distance,
                verticalDegrees: camera.fov,
                pxPerMetre,
                rms: Math.sqrt(samples.reduce((s, p) => s + p.error ** 2, 0) / samples.length),
                max: Math.max(...samples.map((p) => Math.abs(p.error))),
                distinct: new Set(samples.map((s) => s.measured.toFixed(4))).size,
                samples,
              })
            }
          marker.dispose()
        }
        scene.clear()
        plane.dispose()
        green.dispose()
        red.dispose()
        await gpu.dispose()
        return { device, clipping, reversed, gaps, depths, jitter }
      },
      { gl, reverse, width, height },
    )
    report.tests.push(data)
    console.log(data.device.api, data.device.name, 'reversed', data.reversed, data.skipped ?? '')
    if (!data.skipped) {
      console.table(
        data.depths.map(({ distance, d24, first, stableFrom }) => ({
          distance,
          d24,
          first,
          stableFrom,
        })),
      )
      console.table(
        data.jitter.map(({ mode, offset, rms, max, distinct }) => ({
          mode,
          offset,
          rms,
          max,
          distinct,
        })),
      )
      for (const d of data.depths)
        assert.ok(!d.visible[0] && d.visible.at(-1), 'Check depth controls at ' + d.distance)
      if (!reverse) assert.ok(data.jitter[0].rms < 1)
    }
    assert.deepEqual(errors, [])
  }
  await writeFile(output + '/results.json', JSON.stringify(report, null, 2) + '\n')
})
