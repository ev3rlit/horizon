// Physical focus is an additional observation, separate from the fixed pinhole acceptance images.
import { writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { makeCamera } from '../../src/offline/transport/camera.ts'
import { dataOf } from '../../src/offline/frame.ts'
import { rotate } from '../../src/scene/math.ts'
import { nativeExecutor } from '@everlight/rendering/offline/node'
import { scanFrame } from '../../../../examples/rendering/spatial-scan/offline.ts'
import { scanPolicy } from '../../../../examples/rendering/spatial-scan/sampling.ts'
import { names, digest, read, zones } from './metrics.mjs'

const forward = (c) => rotate(c.rotation, [0, 0, -1])
const delta = (a, b) => a.map((v, i) => v - b[i])
const dot = (a, b) => a.reduce((s, v, i) => s + v * b[i], 0)
const length = (v) => Math.hypot(...v)
const { still, views } = read('shots')
const measurements = []
const engine = nativeExecutor({ workers: 8 })
try {
  for (const [i, name] of names.slice(0, 3).entries()) {
    const shot = Number(i !== 0)
    const pin = scanFrame(shot, { detail: i === 2 })
    const {
      scene: { camera },
    } = dataOf(pin)
    const [width, height] = pin.size
    assert.deepEqual([width, height], views[i].size)
    assert.equal(pin.time, still.seconds)
    const centre = i === 0 ? [0, 72, -60] : [0, 13.65, 0]
    const axis = forward(camera)
    const focusM = dot(delta(centre, camera.position), axis)
    const focused = scanFrame(shot, { detail: i === 2, focusM })
    assert.equal(pin.sourceKey, focused.sourceKey)
    assert.notEqual(pin.viewKey, focused.viewKey)
    assert.equal(camera.aperture, 2)
    const { lens } = dataOf(focused).options
    assert.equal(lens.sensorHeightM, 0.024)
    const focalM = 0.012 / Math.tan(camera.fov / 2)
    const diameterM = focalM / 2
    const config = { camera, width, height }
    const plane = (p) => {
      const distance = (focusM - dot(delta(p.origin, camera.position), axis)) / dot(p.direction, axis)
      return p.direction.map((v, i) => p.origin[i] + distance * v)
    }
    const base = makeCamera(config)
    const thin = makeCamera({ ...config, lens })
    let maxErrorM = 0,
      maxRadiusM = 0
    const pixels = Uint32Array.from(Object.values(zones(name)).flat())
    for (let j = 0; j < 4096; j++) {
      const p = pixels[(j * 107) % pixels.length],
        x = p % width,
        y = Math.floor(p / width)
      const a = base(x, y, j),
        b = thin(x, y, j)
      maxErrorM = Math.max(maxErrorM, length(delta(plane(a), plane(b))))
      maxRadiusM = Math.max(maxRadiusM, length(delta(b.origin, camera.position)))
    }
    assert(maxErrorM < 1e-10)
    assert(maxRadiusM <= diameterM * 0.5 + 1e-12 && maxRadiusM > diameterM * 0.49)
    const records = []
    for (const f of [pin, focused, pin]) {
      const plan = engine.prepare(f, scanPolicy(16))
      try {
        const { values } = plan.read(pixels, 0, 16)
        assert(values.every(Number.isFinite))
        records.push({
          observation: f.viewKey,
          accumulation: plan.key,
          surface: plan.report.cut.signature,
          hash: digest(values),
          paths: pixels.length * 16,
        })
      } finally {
        plan.release()
      }
    }
    assert.deepEqual(records[0], records[2])
    assert.equal(records[0].surface, records[1].surface)
    assert.notEqual(records[0].accumulation, records[1].accumulation)
    assert.notEqual(records[0].hash, records[1].hash)
    measurements.push({
      name,
      source: pin.sourceKey,
      centre,
      focusM,
      sensorHeightM: lens.sensorHeightM,
      diameterM,
      focalM,
      maxRadiusM,
      maxErrorM,
      records,
    })
    console.log({ name, focusM, diameterM, maxErrorM })
  }
} finally {
  engine.close()
}
writeFileSync(process.argv[2], JSON.stringify(measurements, null, 2) + '\n')
