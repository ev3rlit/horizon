import { strict as assert } from 'node:assert'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { readModelProjectSync } from 'everlight-engine/authoring'
import { compileModelProject } from 'everlight-engine/modeling'
import type { Result } from 'everlight-engine/result'
import { validateWorld, rotate, type Instance, type Vec3 } from '@everlight/rendering/host'
import { openDrive, type DriveWorld, type DriveInput } from '../src/runtime.js'
import { makeRig } from '../../../examples/procedural-world/red-mesa/rig.js'
import { generateTerrain } from '../src/terrain.js'

function value<T>(r: Result<T>): T {
  if (!r.ok) assert.fail(JSON.stringify(r.error))
  return r.value
}
const file = (path: string) => readFileSync(new URL('../../../' + path, import.meta.url), 'utf8')
const pkg = file('examples/procedural-modeling/pickup/talus.model.json')
const road: DriveWorld = {
  main: { point: () => ({ x: 0, z: 0 }), at: () => ({ fx: 0, fz: -1 }) },
  ground: () => ({ surface: 'asphalt', key: ['flat'], height: 0, normal: [0, 1, 0] }),
}
function transformed(a: Instance, v: Float32Array, n: number) {
  const p = [0, 1, 2].map(
    (k) => v[n * 3 + k] * (typeof a.scale === 'number' ? a.scale : (a.scale?.[k] ?? 1)),
  )
  const vector = rotate(a.rotation ?? [0, 0, 0, 1], p as unknown as Vec3)
  return vector.map((k, i) => k + a.position[i])
}

test('v5 rig partitions the original source triangles, both axle lengths and both tessellation levels', () => {
  const model = value(compileModelProject(value(readModelProjectSync({ packageText: pkg }))))
  for (const bedLength of [1580, 2080])
    for (const preview of [false, true]) {
      const { artifact, dimensions } = value(model.evaluate({ ...model.defaults, bedLength }, preview))
      const rig = makeRig(artifact, preview)
      const { world, chassis } = rig
      assert.equal(chassis.rearZ, bedLength === 1580 ? 1.75 : 2.25)
      const { axles } = dimensions as unknown as {
        axles: { station: number; track: number; radius: number }[]
      }
      assert.deepEqual(
        axles.map((a) => [a.station / 1000, a.track / 1000, a.radius / 1000]),
        [chassis.frontZ, chassis.rearZ].map((z) => [z, chassis.halfTrack, chassis.radius]),
      )
      const w = value(openDrive(road, { chassis, initialMps: 5 }))
      const initial = rig.pose(w.state())
      validateWorld({ ...world, instances: initial })
      const spin = initial.find((a) => a.id === 'axle_darkFrontR/9')!
      const caliper = initial.find((a) => a.id === 'axle_darkFrontR/12')!
      assert.ok(spin && caliper)
      const map = new Map(world.meshes.map((m) => [m.id, m]))
      const counts = ['2', '9', '12'].map((k) => map.get('axle_dark/' + k)!.indices.length / 3)
      assert.deepEqual(counts, preview ? [112, 672, 24] : [224, 672, 312])
      const seen = new Set<string>()
      for (const a of initial.filter((a) => a.id.includes('/'))) {
        const m = map.get(a.mesh)!
        for (let i = 0; i < m.indices.length / 3; i++) {
          const source = rig.origin(a.id, i)!
          assert.ok(source.element)
          const key = JSON.stringify([source.instance, source.triangle])
          assert.ok(!seen.has(key))
          seen.add(key)
          const origin = artifact.instances.find((b) => b.id === source.instance)!
          assert.equal(m.indices[i * 3], origin.mesh.indices[source.triangle * 3])
          if (i % 19 !== 0) continue
          const j = m.indices[i * 3],
            p = transformed(a, m.positions, j)
          for (let k = 0; k < 3; k++) {
            const expected: number =
              origin.matrix[9 + k] +
              (k === 2 ? -chassis.rearZ : 0) +
              origin.mesh.positions[j * 3 + k] * origin.matrix[k * 4]
            assert.ok(Math.abs(p[k] - expected) < 1e-6, JSON.stringify({ p, k, expected, id: a.id }))
          }
        }
      }
      const next = rig.pose(value(w.tick(8)))
      assert.deepEqual(next.find((a) => a.id === caliper.id)!.rotation, caliper.rotation)
      assert.notDeepEqual(next.find((a) => a.id === spin.id)!.rotation, spin.rotation)
      for (const side of ['L', 'R']) {
        const tire = next.find((a) => a.id === 'wheel_rubberFront' + side)!
        const radial = rotate(tire.rotation!, [0, -1, 0])
        assert.ok(radial[2] > 0)
      }
      w.dispose()
    }
})

test('A crosses the real gravel edge in order and returns under the nine-command tape T', () => {
  const fixtures = 'docs/features/procedural-world/verification/'
  const land = generateTerrain(JSON.parse(file(fixtures + 'red-mesa.world.json')), undefined, true)
  const { steps, commands } = JSON.parse(file(fixtures + 'drive-input.json')) as {
    steps: number
    commands: DriveInput[]
  }
  const w = value(openDrive(land))
  for (const e of commands) value(w.submit(e))
  let previous = w.state().contacts
  const transitions: string[] = []
  w.subscribe(({ state: s }) => {
    s.contacts.forEach((c, i) => {
      if (c.surface !== previous[i].surface) transitions.push(i + ' ' + c.surface)
    })
    previous = s.contacts
  })
  for (let i = 0; i < steps; i += 8) value(w.tick(8))
  assert.deepEqual(transitions, ['1 gravel', '3 gravel', '1 asphalt', '3 asphalt'])
  assert.equal(w.state().mode, 'drive')
  assert.ok(w.state().vMps < 15)
  w.dispose()
})
