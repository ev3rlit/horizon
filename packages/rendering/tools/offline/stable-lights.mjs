// Average pixel values can coincide for two different lamps (55 × 1800 = 18 × 5500).
// Pair first hits by surface and inspect the individual unfiltered camera samples instead.
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { nativeExecutor } from '@everlight/rendering/offline/node'
import { dataOf } from '../../src/offline/frame.ts'
import { scanFrame } from '../../../../examples/rendering/spatial-scan/offline.ts'
import { scanPolicy } from '../../../../examples/rendering/spatial-scan/sampling.ts'
import { read, digest } from './metrics.mjs'
const [source, out] = process.argv.slice(2)
const edits = JSON.parse(readFileSync(source))
const { still, structure, desert, emission } = read('shots')
const checks = {}
const engine = nativeExecutor({ workers: 2 })
try {
  for (const [i, name] of ['structure', 'desert'].entries()) {
    const { original, scanOff } = edits[name]
    const lamps =
      i === 0 ? { sodium: structure.sodium, filament: structure.filament } : { seam: desert.seam }
    const policy = scanPolicy(original.spp, still.seed)
    const capture = async (record) => {
      const frame = scanFrame(i, record.patch)
      assert.deepEqual({ ...frame }, record.frame)
      const {
        scene: { world },
      } = dataOf(frame)
      const view = engine.prepare(frame, policy)
      assert.equal(view.key, record.key)
      assert.equal(view.report.cut.signature, record.cut)
      const center = await view.center()
      for (const channel of ['instance', 'depth', 'normal'])
        assert.equal(digest(center[channel]), record.hashes[channel])
      return { view, center, world }
    }
    const a = await capture(original)
    const b = await capture(scanOff)
    const result = (checks[name] = {})
    for (const [surface, power] of Object.entries(lamps)) {
      const list = []
      for (let pixel = 0; pixel < a.center.instance.length; pixel++) {
        const row = a.center.instance[pixel]
        if (
          row !== -1 &&
          a.world.instances[row].surface === surface &&
          b.center.instance[pixel] === row &&
          b.world.instances[row].surface === surface
        )
          list.push(pixel)
      }
      const pixels = Uint32Array.from(list)
      const { spp } = original
      const sample = (view) => (pixels.length ? view.read(pixels, 0, spp).values : new Float64Array())
      const before = sample(a.view),
        after = sample(b.view)
      const matched = []
      const expected = emission.amber.map((c) => c * power)
      for (let j = 0; j < pixels.length; j++) {
        let hits = 0
        for (let n = 0; n < spp; n++) {
          const k = (j * spp + n) * 9
          if (
            expected.every(
              (v, c) => Math.abs(before[k + c] - v) <= 1e-6 && before[k + c] === after[k + c],
            )
          )
            hits++
        }
        if (hits) matched.push([pixels[j], hits])
      }
      result[surface] = {
        power,
        expected,
        centers: list.length,
        pixels: matched.length,
        hits: matched.reduce((sum, r) => sum + r[1], 0),
        before: digest(before),
        after: digest(after),
        matched,
      }
      console.log(name, surface, list.length, matched.length, result[surface].hits)
    }
    assert(result[i === 0 ? 'sodium' : 'seam'].hits > 0)
    a.view.release()
    b.view.release()
  }
  writeFileSync(out, JSON.stringify(checks) + '\n')
} finally {
  engine.close()
}
