import assert from 'node:assert/strict'
import { test } from 'node:test'
import { compilePlan, feature, pass, write, wgsl } from '../src/index'
import { createRecordingDevice } from '../src/device/recording'
import { linkProgram } from '../src/shader'
import { plain } from './gpu/temporal.world'
import {
  rank,
  rankVolume,
  white,
  distribution,
  pick,
  estimate,
  sampleLights,
  sampleTap,
  farSurfaceModule,
  farSurfaceShader,
  stableHash,
} from '../src/far/surface'

test('T5: all 64 slices are permutations, each pixel covers 64 strata and repeats', () => {
  const v = rankVolume(101)
  assert.equal(v.data.byteLength, 2097152)
  for (let i = 0; i < 64; i++) {
    const seen = new Uint8Array(16384)
    for (let j = 0; j < 16384; j++) seen[v.data[i * 16384 + j]]++
    assert.ok(seen.every((x) => x === 1))
  }
  for (let x = 0; x < 128; x++) {
    const pixel = [x, 51] as const
    assert.equal(
      new Set(Array.from({ length: 64 }, (_, i) => Math.floor(rank(pixel, i, 101) * 64))).size,
      64,
    )
    assert.equal(rank(pixel, 0, 101), rank(pixel, 64, 101))
    assert.notEqual(rank(pixel, 0, 101, 1), rank(pixel, 0, 101, 2))
  }
  assert.equal(stableHash([-1.25, 12], 3, 11), stableHash([-1.25, 12], 3, 11))
})

// Separable DFT of a synthetic 30% coverage residual. Independent of the rank construction.
function power(sample: (x: number, y: number) => number) {
  const n = 64,
    k = n / 8
  let sum = 0
  for (let u = -k; u <= k; u++) {
    const rows = Array.from({ length: n }, (_, y) => {
      let re = 0,
        im = 0
      for (let x = 0; x < n; x++) {
        const a = (2 * Math.PI * u * x) / n,
          value = sample(x, y)
        re += value * Math.cos(a)
        im += value * Math.sin(a)
      }
      return [re, im]
    })
    for (let v = -k; v <= k; v++) {
      if (!(u || v) || u * u + v * v > k * k) continue
      let re = 0,
        im = 0
      rows.forEach(([r, i], y) => {
        const a = (2 * Math.PI * v * y) / n
        re += r * Math.cos(a) - i * Math.sin(a)
        im += r * Math.sin(a) + i * Math.cos(a)
      })
      sum += re * re + im * im
    }
  }
  return sum
}
test('T5: low-frequency power below white in the same 64² window over eight seeds', () => {
  let blue = 0,
    baseline = 0
  for (const seed of [101, 211, 307, 401, 503, 601, 701, 809]) {
    blue += power((x, y) => Number(rank([x, y], 0, seed) < 0.3) - 0.3)
    baseline += power((x, y) => Number(white(x, y, seed) < 0.3) - 0.3)
  }
  assert.ok(blue < baseline, JSON.stringify({ blue, baseline }))
})

test('T5: mass, directional PDF, signed taps and full fallback', () => {
  const dist = distribution([1, 3])!
  assert.deepEqual(
    [0.125, 0.375, 0.625, 0.875].map((u) => pick(dist, u).index),
    [0, 1, 1, 1],
  )
  assert.equal(distribution([0, 0]), null)
  assert.throws(() => distribution([-1, 2]))
  assert.throws(() => estimate({ index: 0, pdf: 1, measure: 'solidAngle' }, [1, 1, 1]))
  assert.equal(
    estimate({ index: 0, pdf: 0.5, measure: 'solidAngle' }, [4, 4, 4], { cosine: 0.25, brdf: [1, 1, 1] })
      .second[0],
    4,
  )
  assert.equal(sampleLights([{ bound: 0 }, { bound: 1 }], (i) => [i + 1, 2, 3], 0.75).value[0], 3)
  const us = [0.125, 0.375, 0.625, 0.875]
  assert.ok(
    Math.abs(
      us.reduce(
        (s, u) => s + sampleLights([{ bound: 1 }, { bound: 3 }], (i) => [i + 1, 2, 3], u).value[0],
        0,
      ) /
        4 -
        3,
    ) < 1e-12,
  )
  assert.equal(
    us.reduce((s, u) => s + sampleTap([-0.5, 1.5], (i) => [i + 1, 3, 2], u).value[0], 0) / 4,
    2.5,
  )
})

for (const compute of [true, false])
  test('rank, hash, area, roughness and glints link for ' + (compute ? 'WGSL' : 'GLSL'), () => {
    const device = createRecordingDevice({ compute })
    try {
      const f = feature(
        'test.farSampling',
        { category: 'lighting', description: 'Sampled masks.' },
        farSurfaceModule,
        pass.image('test.farSampling', {
          effect: true,
          writes: [write('scene.reactive', { as: 'value' })],
          program: {
            uses: [farSurfaceModule.id],
            code: wgsl`fn kernel(id: vec3u) -> Out {
        let p = vec2f(id.xy);
        let r = far_rank(p, 3u, 101u);
        let h = far_hash(p, 0.5, 2u);
        let value = far_roughness(0.5, vec2f(0.01)) * far_glint(0.2, 0.1, r);
        return Out(vec4f(select(0.0, value, far_hit(0.3, h))));
      }`,
          },
        }),
      )
      const plan = compilePlan(plain(f), device.capabilities)
      const row = plan.passes.find((p) => p.pass.id === 'test.farSampling')!
      assert.ok(linkProgram(row, 0, plan, device.language).key)
      assert.match(farSurfaceShader(device.language), /far_rank/)
    } finally {
      device.dispose()
    }
  })
