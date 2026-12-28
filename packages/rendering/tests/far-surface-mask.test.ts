import assert from 'node:assert/strict'
import { test } from 'node:test'
import { compilePlan } from '../src/index'
import { createRecordingDevice } from '../src/device/recording'
import { linkProgram } from '../src/shader'
import { plain } from './gpu/temporal.world'
import { areaTexture, farMaskMaterial } from '../src/far/surface'
import { textureMips } from '../src/scene/images'
import { cascadedShadows, reflectionProbes } from '../src/features'

test('a raw 30% white mask and a uniform mask produce different final scene mips', () => {
  const pixels = new Uint8Array(400).fill(255)
  for (let i = 0; i < 100; i++) pixels[i * 4 + 3] = i < 30 ? 255 : 0
  const source = { width: 10, height: 10, encoding: 'color', id: 'leaves', pixels } as const
  const mip = () => textureMips(areaTexture(source, 0.5, 'area'), 10, 10).at(-1)!.pixels
  assert.ok(Math.abs(mip()[3] / 255 - 0.3) < 0.003)
  assert.ok(Math.abs(((mip()[0] / 255 + 0.055) / 1.055) ** 2.4 - 0.3) < 0.005)
  for (let i = 0; i < 100; i++) pixels[i * 4 + 3] = 77
  assert.deepEqual([...mip()], [0, 0, 0, 0])
  assert.equal(pixels[3], 77)
})
for (const compute of [true, false])
  test('same area material links for geometry, shadow and probes ' + compute, () => {
    const device = createRecordingDevice({ compute })
    try {
      const plan = compilePlan(
        plain(
          farMaskMaterial('shrubs', {
            mode: 'hashed',
            seed: 101,
            displacement: { amplitude: 0.03, cycles: 6, speed: 2 },
          }),
          farMaskMaterial('gravel', { mode: 'stochastic', seed: 51 }),
          cascadedShadows(),
          reflectionProbes(),
        ),
        device.capabilities,
      )
      const consumed = new Set<string>()
      for (const row of plan.passes)
        row.programs.forEach((program, i) => {
          if (program.material !== 'shrubs' && program.material !== 'gravel') return
          assert.ok(linkProgram(row, i, plan, device.language).key)
          consumed.add(row.feature)
        })
      assert.ok(consumed.size >= 3, [...consumed].join(','))
    } finally {
      device.dispose()
    }
  })
