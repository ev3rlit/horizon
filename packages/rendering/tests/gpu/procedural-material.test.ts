import assert from 'node:assert/strict'
import test from 'node:test'
import { bakeMaterial, restoreMaterial } from '@everlight/rendering/material'
import { captureScene } from './material.kit'
import { wall, bake, filtered, grid } from './procedural-material.scene'
for (const backend of ['webgpu', 'webgl2'] as const)
  test('wall bake and restoration on ' + backend, async (t) => {
    const captures = await captureScene('procedural-material', backend, [
      ...bake.planes,
      ...filtered.planes,
      'scene.resolved',
    ])
    for (const target of [bake, filtered]) {
      const samples = target === bake ? 1 : 4
      const cpu = bakeMaterial(wall, { ...grid, samples })
      const gpu = { ...cpu, planes: target.planes.map((id) => captures[id].data as Float32Array) }
      let color = 0,
        rough = 0,
        height = 0,
        restore = 0
      const angles: number[] = []
      const n = grid.width * grid.height
      for (let i = 0; i < n; i++) {
        const a = restoreMaterial(cpu, i),
          b = restoreMaterial(gpu, i)
        for (let j = 0; j < 3; j++) {
          color += Math.abs(a.color[j] - b.color[j]) / (3 * n)
          if (target === bake)
            restore += Math.abs(b.color[j] - captures['scene.resolved'].data[4 * i + j]) / (3 * n)
        }
        rough += Math.abs(a.roughness - b.roughness) / n
        height = Math.max(height, Math.abs(a.heightM - b.heightM))
        angles.push(
          (Math.acos(
            Math.min(
              1,
              Math.max(
                -1,
                a.normal.reduce((s, v, k) => s + v * b.normal[k], 0),
              ),
            ),
          ) *
            180) /
            Math.PI,
        )
      }
      const p95 = angles.sort((a, b) => a - b)[Math.floor(0.95 * n)]
      t.diagnostic(
        JSON.stringify({
          samples,
          color,
          rough,
          height,
          p95,
          restore: target === bake ? restore : null,
        }),
      )
      assert.ok(color <= 0.002 && rough <= 0.002 && height <= 0.00001 && p95 <= 1 && restore <= 0.002)
    }
  })
