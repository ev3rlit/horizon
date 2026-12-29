import test from 'node:test'
import assert from 'node:assert/strict'
import { bakeMaterial, restoreMaterial } from '@everlight/rendering/material'
import { cases, size } from './catalog-material.scene'
import { captureScene } from './material.kit'

for (const api of ['webgpu', 'webgl2'] as const)
  test('catalog surface paths on ' + api, async (t) => {
    const frames = await captureScene(
      'catalog-material',
      api,
      cases.flatMap((c) => [...c.bake.planes, ...c.targets]),
    )
    for (const { id, base, wet, bake, targets, grid } of cases) {
      const raw = bakeMaterial(base, grid),
        live = bakeMaterial(wet, grid)
      const restored = { ...raw, planes: bake.planes.map((key) => frames[key].data as Float32Array) }
      const errors = [0, 0, 0, 0]
      const n = size * size
      for (let i = 0; i < n; i++) {
        const a = restoreMaterial(raw, i),
          b = restoreMaterial(live, i),
          r = restoreMaterial(restored, i)
        for (const [k, p] of [a, a, b].entries()) {
          for (const [j, x] of [...p.color, p.roughness].entries())
            errors[k] += Math.abs(x - frames[targets[k]].data[i * 4 + j]) / (4 * n)
        }
        errors[3] += Math.abs(r.heightM - a.heightM) / n
      }
      t.diagnostic(JSON.stringify({ id, errors }))
      assert.ok(errors.slice(0, 3).every((x) => x < 0.002) && errors[3] < 0.00001, id + ' ' + errors)
    }
  })
