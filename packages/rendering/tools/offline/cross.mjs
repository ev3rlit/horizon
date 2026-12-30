// Use identical pixel indices, counters and material records on both CPU backends.
// This is a lowering cross-check. The independent image oracle lives under oracle/.
import { writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { prepareTrace, pathTrace } from '@everlight/rendering/offline'
import { nativeExecutor } from '@everlight/rendering/offline/node'
import { scanFrame } from '../../../../examples/rendering/spatial-scan/offline.ts'
import { scanPolicy } from '../../../../examples/rendering/spatial-scan/sampling.ts'
import { names, digest } from './metrics.mjs'
const results = []
const engine = nativeExecutor({ workers: 8 })
try {
  for (const [index, name] of names.slice(0, 3).entries()) {
    const width = 320,
      height = 240
    const f = scanFrame(index === 0 ? 0 : 1, { size: [width, height], time: 7.68, detail: index === 2 })
    for (const [method, fn] of [
      ['uniform', pathTrace],
      ['grouped', scanPolicy],
    ]) {
      const policy = fn(4, 1306)
      const native = engine.prepare(f, policy)
      try {
        const portable = prepareTrace(f, policy)
        assert.deepEqual(native.report.cut, portable.cut)
        const points = Uint32Array.from(
          { length: 512 },
          (_, k) => (k * 17987 + 27099) % (width * height),
        )
        const { values } = native.read(points, 0, 4)
        const center = await native.center()
        const ref = new Float64Array(values.length)
        let relative = 0,
          absolute = 0,
          depth = 0
        for (const [i, pixel] of points.entries()) {
          const x = pixel % width,
            y = Math.floor(pixel / width)
          const hit = portable.integrator.center(x, y)
          assert.equal(hit.instance, center.instance[pixel])
          depth = Math.max(depth, Math.abs(hit.depth - center.depth[pixel]))
          for (let j = 0; j < 4; j++) {
            const { emission, direct, indirect } = portable.integrator.sample(x, y, j)
            const first = (4 * i + j) * 9
            ref.set([...emission, ...direct, ...indirect], first)
            for (let k = first; k < first + 9; k++) {
              const error = Math.abs(values[k] - ref[k])
              relative = Math.max(relative, error / Math.max(1, Math.abs(ref[k])))
              absolute = Math.max(absolute, error)
            }
          }
        }
        const row = {
          name,
          method,
          frame: f,
          build: native.report.build,
          cut: native.report.cut,
          points: digest(points),
          samples: values.length / 9,
          portable: digest(ref),
          native: digest(values),
          relative,
          absolute,
          depth,
        }
        console.log(name, method, relative, absolute, depth)
        results.push(row)
        writeFileSync(process.argv[2], JSON.stringify(results, null, 2) + '\n')
        assert(relative <= 1e-6 && depth <= 1e-5)
      } finally {
        native.release()
      }
    }
  }
} finally {
  engine.close()
}
