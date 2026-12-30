// Inspect actual rays through the three thin rulers, including the preceding frames.
// Neither the world, camera, clip resolution nor sampling policy is replaced.
import { writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { nativeExecutor } from '@everlight/rendering/offline/node'
import { rotate } from '../../src/scene/math.ts'
import { dataOf } from '../../src/offline/frame.ts'
import { scanFrame } from '../../../../examples/rendering/spatial-scan/offline.ts'
import { scanPolicy } from '../../../../examples/rendering/spatial-scan/sampling.ts'
import { read, spp } from './metrics.mjs'
const { clip, desert } = read('shots')
const engine = nativeExecutor()
const records = []
function project(camera, size, point) {
  const [x, y, z, w] = camera.rotation
  const [X, Y, Z] = rotate(
    [-x, -y, -z, w],
    point.map((n, i) => n - camera.position[i]),
  )
  const f = (-0.5 * size[1]) / (Math.tan(camera.fov * 0.5) * Z)
  return [Math.floor(size[0] * 0.5 + X * f), Math.floor(size[1] * 0.5 - Y * f)]
}
try {
  for (const radius of desert.radiiM)
    for (const [i, mark] of desert.marks.entries()) {
      const [x, , z] = mark.position
      const t = (clip.periodSeconds * Math.hypot(x, z)) / radius
      const n = Math.ceil(t * clip.fps)
      const rows = []
      for (let frame = n - 2; frame <= n + 3; frame++) {
        const source = scanFrame(1, { radius, frame, shutter: 0 })
        const {
          scene: { world, camera },
        } = dataOf(source)
        const ruler = world.instances.filter((r) => r.mesh === 'scale')[i]
        const point = [...ruler.position]
        point[1] += ruler.scale[1] * 0.85
        const [u, v] = project(camera, source.size, point)
        const [width, height] = source.size
        assert(u >= 2 && u < width - 2 && v >= 6 && v < height - 6)
        const ids = Uint32Array.from(
          { length: 65 },
          (_, p) => (v + Math.floor(p / 5) - 6) * width + u + (p % 5) - 2,
        )
        const plan = engine.prepare(source, scanPolicy(256))
        try {
          const { values } = plan.read(ids, 0, 256)
          const signal = spp.map((k) => {
            let energy = 0,
              hit = 0
            for (let p = 0; p < ids.length; p++)
              for (let j = 0; j < k; j++) {
                const q = (256 * p + j) * 9
                const r = values[q]
                if (
                  r > 0 &&
                  Math.abs(values[q + 1] - 0.57 * r) < 1e-7 &&
                  Math.abs(values[q + 2] - 0.238 * r) < 1e-7
                ) {
                  hit++
                  energy += r
                }
              }
            return { spp: k, hit, red: energy / (ids.length * k) }
          })
          rows.push({
            n: frame,
            time: frame / clip.fps,
            source: source.sourceKey,
            view: source.viewKey,
            key: plan.key,
            u,
            v,
            signal,
          })
        } finally {
          plan.release()
        }
      }
      const crossings = spp.map((_, k) => rows.find((v) => v.signal[k].hit > 0)?.n)
      records.push({ radius, index: i, mark, t, n, crossings, rows })
      console.log(
        radius,
        i,
        n,
        crossings,
        rows.map((v) => v.signal[0].red.toFixed(3)),
      )
      writeFileSync(process.argv[2], JSON.stringify(records, null, 2) + '\n')
    }
  assert.deepEqual(records.slice(6), records.slice(0, 3))
  for (const r of records) assert(r.crossings.every((n) => n === r.n))
} finally {
  engine.close()
}
