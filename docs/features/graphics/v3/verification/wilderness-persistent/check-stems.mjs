// No browser or engine dependencies. Decode each component of both
// endpoints and remeasure the worst drift and shortening on the path.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { gunzipSync } from 'node:zlib'
import { join } from 'node:path'

const root = process.argv[2] ?? fileURLToPath(new URL('./stems', import.meta.url))
const distances = [
  3.2, 2.81, 2.8, 2.79, 2.4, 2, 1.5, 1, 0.75, 0.6, 0.5, 0.4, 0.35, 0.3, 0.25, 0.2, 0.15, 0.1, 0.05, 0,
]
const pitch = 512 * 3,
  stride = pitch * 4
for (const version of ['03', '04'])
  for (const api of ['webgpu', 'webgl2'])
    for (const height of [1080, 2160]) {
      const name = ['stems', version, api, height].join('-')
      const meta = JSON.parse(readFileSync(join(root, name + '.json'), 'utf8'))
      assert.deepEqual([meta.version, meta.api, meta.height], [version, api, height])
      assert.ok(
        !meta.renderer.isFallbackAdapter && !/swiftshader|llvmpipe/i.test(JSON.stringify(meta.renderer)),
      )
      assert.deepEqual(
        meta.vertices.map((x) => x[0]),
        ['detail', 'blades', 'ears', 'tufts'],
      )
      assert.deepEqual(
        meta.poses,
        [0.35, 1.63].flatMap((y) => distances.map((d) => [y, d])),
      )
      const compressed = readFileSync(join(root, name + '.f32.gz'))
      assert.equal(createHash('sha256').update(compressed).digest('hex'), meta.sha256)
      const bytes = gunzipSync(compressed)
      assert.equal(bytes.length, stride * 40 * 4)
      for (let k = stride * 4; k < bytes.length; k++) bytes[k] ^= bytes[k - stride * 4]
      const v = Array.from({ length: 40 * stride }, (_, i) => bytes.readFloatLE(i * 4))
      assert.ok(v.every(Number.isFinite))
      const drift = (a, b) => Math.hypot(v[a] - v[b], v[a + 1] - v[b + 1], v[a + 2] - v[b + 2])
      let peak = 0
      for (const [j, { altitude, seam, peaks }] of meta.runs.entries()) {
        const base = j * 20 * stride
        assert.equal(altitude, meta.poses[j * 20][0])
        let jump = 0
        for (let t = 0; t < 4; t++)
          for (let i = 0; i < pitch; i += 3) {
            const k = base + t * stride + i
            jump = Math.max(jump, drift(k, k + pitch))
          }
        assert.ok(jump < 0.00001)
        assert.equal(jump, seam)
        for (const [band, [id]] of meta.vertices.entries()) {
          let lost = 0,
            root = 0,
            tip = 0
          for (let i = 0; i < 256; i++) {
            const a = base + pitch * band + 3 * i,
              b = a + 3 * 256
            const ref = v[b + 1] - v[a + 1]
            assert.ok(ref > 0)
            let low = ref
            for (let step = stride; step < stride * 20; step += stride) {
              low = Math.min(low, v[b + step + 1] - v[a + step + 1])
              root = Math.max(root, drift(a, a + step))
              tip = Math.max(tip, drift(b, b + step))
            }
            lost += Number(low < 0.9 * ref)
          }
          assert.deepEqual({ root, tip, lost }, peaks[id])
          peak = Math.max(peak, root, tip)
          if (version === '04') assert.ok(lost === 0 && peak < 0.00001)
        }
      }
      assert.equal(meta.runs.length, 2)
      console.log(
        name,
        'shortened detail/tufts',
        meta.runs[0].peaks.detail.lost,
        meta.runs[1].peaks.tufts.lost,
        'max m',
        peak,
      )
    }
