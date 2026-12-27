import assert from 'node:assert/strict'
import test from 'node:test'
import { reference } from '../docs/features/procedural-modeling/verification/p2-reference.mts'
import { corridor } from '../examples/procedural-modeling/corridor.js'
import { cpuSamples } from '../examples/procedural-modeling/p2-probes.js'

test('B03: two seeds and two poses meet all 256 predeclared targets, including chart weights and centre visibility', () => {
  const expected = [...reference()]
  let compared = 0
  for (const seed of [42, 43]) {
    const charts = new Map<string, string>()
    for (const pose of [0, 1] as const) {
      const { artifact } = corridor({ seed, pose, budget: 'high' })
      const rows = cpuSamples(artifact, seed, pose)
      assert.equal(rows.length, 32)
      for (const row of rows) {
        const key = row.part + row.id
        if (pose === 0) charts.set(key, JSON.stringify(row.corners))
        assert.equal(charts.get(key), JSON.stringify(row.corners))
        for (const api of ['webgl2', 'webgpu']) {
          const ref = expected.filter(
            (r) =>
              r.api === api &&
              r.seed === seed &&
              r.pose === pose &&
              r.part === row.part &&
              r.id === row.id,
          )
          assert.equal(ref.length, 1)
          const [e] = ref
          for (const name of ['face', 'pixel', 'texel', 'weights'] as const)
            assert.deepEqual(row[name], e[name])
          for (const name of ['local', 'world', 'rgba'] as const)
            e[name].forEach((v, i) =>
              assert.ok(Math.abs(v - row[name][i]) < 1e-7, key + '/' + name + '/' + i),
            )
          assert.ok(Math.abs(row.centreDepth - e.centreDepth) < 1e-7)
          compared++
        }
      }
      assert.deepEqual(cpuSamples(corridor({ seed, pose, budget: 'low' }).artifact, seed, pose), rows)
    }
  }
  assert.equal(compared, 256)
})

test('B03: a nearer part, missing chart or changed UV cannot be silently substituted', () => {
  const { artifact } = corridor({ seed: 42, pose: 0, budget: 'high' })
  const panel = artifact.instances[0]
  const block = {
    ...panel,
    id: 'occluder',
    part: 'screen',
    matrix: [1, 0, 0, 0, 1, 0, 0, 0, 1, 5, 1, 3] as const,
  }
  assert.throws(
    () => cpuSamples({ ...artifact, instances: [block, ...artifact.instances] }, 42, 0),
    /Occluded/,
  )
  assert.throws(
    () => cpuSamples({ ...artifact, instances: artifact.instances.slice(1) }, 42, 0),
    /chart/,
  )
  panel.mesh.uvs![2 * 8] = 0.5
  const [a] = cpuSamples(artifact, 42, 0)
  assert.notEqual(a.rgba[2], 0.2)
  assert.equal(a.rgba[1], 0)
})
