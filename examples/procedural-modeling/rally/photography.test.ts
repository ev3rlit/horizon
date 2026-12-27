import { readFileSync } from 'node:fs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { createRecordingDevice } from '../../../packages/rendering/src/backend'
import { decodeEnvironment, type Location } from './environment'
import { photoRenderer, photoDocument, photoWorld } from './photography'
import { base } from './parts'
import { buildV4 } from './car'
import { camera } from './camera'
const source = (name: Location) =>
  readFileSync(new URL('./lighting/' + name + '.rgba16f.gz', import.meta.url))
const car = buildV4()
test('Radiance inputs have independent hashes, unit rotations and bounded linear channels', async () => {
  const env = await decodeEnvironment('studio', source('studio'))
  const next = await decodeEnvironment('studio', source('studio'), env.rotation + Math.PI / 2)
  assert.notEqual(next.digest, env.digest)
  assert.ok(Math.abs(next.key.direction[0] - env.key.direction[2]) < 1e-6)
  await assert.rejects(decodeEnvironment('outdoor', source('studio')))
  await assert.rejects(decodeEnvironment('studio', source('studio'), NaN))
})
for (const compute of [true, false])
  test('Photo composition on recorded device compute=' + compute, async () => {
    const device = createRecordingDevice({ compute })
    try {
      for (const name of ['studio', 'outdoor'] as const) {
        const env = await decodeEnvironment(name, source(name))
        const make = photoWorld(env)
        let writes = 0
        const renderer = photoRenderer(device, env, () => writes++)
        try {
          const world = make(car, car.artifact(), base, name)
          const view = await renderer.view({
            id: 'test',
            world,
            document: photoDocument(name, env),
            camera: camera('Bfront'),
            size: [320, 180],
            jitter: true,
          })
          try {
            const faces = []
            for (let i = 0; i < 9; i++) {
              if (i) {
                const state = { ...base, revision: i },
                  w = make(car, car.artifact(state), state, name)
                assert.ok(w.surfaces.every((s, j) => s === world.surfaces[j]))
                await view.update({ world: w })
              }
              view.render({ time: i / 60, delta: 1 / 60 })
              const inspection = view.inspect()
              const ran = inspection.passes.filter((p) => p.state === 'ran').map((p) => p.pass)
              assert.equal(ran.includes('lighting.sky'), !i)
              const order = ['glass.compose', 'temporal.accumulate', 'toneMapping', 'present.show'].map(
                (k) => ran.indexOf(k),
              )
              assert.ok(
                order.every((v, i) => v >= 0 && (!i || v > order[i - 1])),
                JSON.stringify(ran),
              )
              faces.push(inspection.metrics['render.probes.faces'] ?? 0)
            }
            assert.equal(writes, 1)
            assert.deepEqual(faces, name === 'studio' ? [2, 2, 2, 2, 2, 2, 0, 0, 0] : Array(9).fill(0))
          } finally {
            view.dispose()
          }
        } finally {
          renderer.dispose()
        }
      }
      assert.deepEqual(device.live, [])
    } finally {
      device.dispose()
    }
  })
