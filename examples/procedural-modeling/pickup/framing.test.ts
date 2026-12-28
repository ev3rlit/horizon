import test from 'node:test'
import assert from 'node:assert/strict'
import { Quaternion, Vector3 } from 'three'
import { Orbit } from './orbit'
import { shots, type Shot } from './studio'
import { edit, keys, defaults, presets, type Values } from './parameters'
import { truck } from './truck'

test('fixed presets frame the assembly without following a load box edit', (t) => {
  // At the transition between horizontal and vertical fit, neither axis has
  // extra space. Narrower and wider hosts only gain margin on one axis.
  const size = [364, 190] as const
  const model = truck()
  t.after(model.dispose)
  const cameras = (Object.keys(shots) as Shot[]).map((shot) => {
    const orbit = new Orbit(shot),
      cam = orbit.camera(size)
    const v = Math.tan(cam.fov * 0.5)
    return {
      orbit,
      cam,
      shot,
      q: new Quaternion(...cam.rotation).invert(),
      v,
      h: (v * size[0]) / size[1],
    }
  })
  const vec = new Vector3()
  const samples = [
    ...presets.map((p) => p.values),
    { ...defaults, bedLength: 2080 },
    ...[-1, 1].map((s) => keys.reduce<Values>((p, k) => edit(p, k, s * 1e5), defaults)),
    {
      ...defaults,
      cabLength: 2480,
      hoodLength: 1460,
      bedLength: 2130,
      clearance: 195,
      bodyWidth: 2020,
      tread: 315,
      tire: 880,
      flare: 115,
    },
  ]
  let worst = 0
  for (const input of samples) {
    const p = model.evaluate(input)
    for (const { orbit, cam, shot, q, v, h } of cameras) {
      assert.deepEqual(orbit.camera(size), cam)
      let extent = 0
      for (const { mesh, matrix: m } of p.artifact.instances) {
        const a = mesh.positions
        for (let i = 0; i < a.length; i += 3) {
          vec
            .set(
              a[i] * m[0] + m[9] - cam.position[0],
              a[i + 1] + m[10] - cam.position[1],
              a[i + 2] + m[11] - cam.position[2],
            )
            .applyQuaternion(q)
          if (-vec.z <= cam.near) assert.fail(shot + ' near plane')
          extent = Math.max(extent, Math.abs(vec.x / h / vec.z), Math.abs(vec.y / v / vec.z))
        }
      }
      worst = Math.max(worst, extent)
      assert.ok(extent < 1, shot + ' clipped at ' + extent)
    }
  }
  t.diagnostic(JSON.stringify({ combinations: samples.length * cameras.length, worst }))
})
