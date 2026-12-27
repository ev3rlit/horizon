import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import { tsImport } from 'tsx/esm/api'

// Resolve the example's public imports exactly as its own TS project does.
const project = new URL('../../../examples/rendering/', import.meta.url)
const load = (file: string) =>
  tsImport(new URL(file, project).href, {
    parentURL: import.meta.url,
    tsconfig: fileURLToPath(new URL('tsconfig.json', project)),
  })
const { observe } = await load('water/checks.ts')
const shore = 'rendering/water/shore'
const calm = 'rendering/water/calm'
for (const profile of ['wgsl-compute', 'glsl-raster']) {
  async function check(example: string, variant: string, scope = 'plan') {
    const { observed, difference } = await observe(variant, profile, scope, example)
    assert.equal(difference, null)
    const outcome = scope === 'recording' ? 'submitted' : variant === 'both' ? 'rejected' : 'compiled'
    assert.equal(observed.outcome, outcome)
    return Object.fromEntries(
      observed.facts.map(({ id, value }: { id: string; value: unknown }) => [id, value]),
    )
  }

  test('R2: replace the old resolve without disturbing later writers on ' + profile, async () => {
    const bad = await check(shore, 'both')
    const { resource, stage, passes } = bad['render.ambiguousOrder'].context
    assert.deepEqual(
      [resource, stage, passes],
      ['scene.resolved', 'resolve', ['resolve.bilinear', 'temporal.sharpen']],
    )
    const base = await check(shore, 'base')
    assert.deepEqual(base['scene.resolved'].producers, ['resolve.bilinear', 'bloom.apply'])
    const current = await check(shore, 'default')
    assert.deepEqual(current['scene.resolved'].producers, ['temporal.sharpen', 'bloom.apply'])
    assert.deepEqual(current.diff.removed, ['resolve.bilinear'])
    assert.deepEqual(current.diff.added, [
      'water.reactive',
      'temporal.prepare',
      'temporal.accumulate',
      'temporal.sharpen',
    ])
  })

  test(
    'R3: open water keeps shading and both shore frames reach the recorder on ' + profile,
    async () => {
      for (const [example, variant] of [
        [calm, 'default'],
        [shore, 'open'],
      ]) {
        const open = await check(example, variant)
        assert.ok(!open.passes.includes('terrain.draw') && open.passes.includes('water.shade'))
        assert.deepEqual(
          open['scene.depth'].producers,
          profile === 'wgsl-compute' ? ['geometry.drawEarly', 'geometry.drawLate'] : ['geometry.draw'],
        )
      }
      const frames = await check(shore, 'default', 'recording')
      assert.equal(frames.submitted, 2)
      for (const id of [
        'terrain.draw',
        'lighting.direct',
        'cloud.trace',
        'cloud.composite',
        'water.shade',
        'water.reactive',
        'temporal.prepare',
        'temporal.accumulate',
        'temporal.sharpen',
        'present.show',
      ])
        assert.ok(frames.ran.includes(id), id)
    },
  )
}
