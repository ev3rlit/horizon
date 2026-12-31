// Project the proposed declarations into CPU scene descriptions only.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import * as lighting from '@everlight/rendering/lighting'
import * as offline from '@everlight/rendering/offline'
import * as tracing from '@everlight/rendering/tracing'
import * as observations from '../../../../../../examples/rendering/spatial-scan/hybrid-observations.ts'
import * as scan from '../../../../../../examples/rendering/spatial-scan/offline.ts'
import { policies } from './policy.mts'

const input = JSON.parse(
  readFileSync(
    new URL('../../../../rendering/precomputed-lighting/fixtures/02/observations.json', import.meta.url),
    'utf8',
  ),
)
assert.equal(input.views.length, 5)
for (const expected of input.views) {
  const v = observations.view(expected.id)
  const project = lighting.projector()
  try {
    const play = observations.playback(v)
    const frame = play('cold')
    const source = structuredClone(frame)
    const a01 = await offline.output(frame, offline.realtime())
    const bindings = scan.rasterBindings(frame)
    const [a, b, virtual] = [policies.A, policies.B, policies.V].map((p) =>
      project.project(frame, p, bindings),
    )
    assert(a01.scene.document.features.some((f) => f.id === 'atmosphere'))
    assert.deepEqual(a01.scene.camera, a.scene.camera)
    for (const shot of [a, b, virtual]) {
      assert.deepEqual(
        [shot.sourceKey, shot.viewKey, shot.time, shot.scene.size],
        [expected.source[0], expected.stillView[0], 7.68, expected.size],
      )
      // Switching to V versions the capture cohort, while all physical inputs stay equal.
      const { revision: _, ...actual } = shot.scene.world
      const { revision: __, ...baseline } = a.scene.world
      assert.equal(actual.instances, baseline.instances)
      assert.equal(actual.meshes, baseline.meshes)
      assert.deepEqual(actual, baseline)
      assert.deepEqual(shot.scene.camera, a.scene.camera)
      assert.deepEqual(shot.scene.document.materials, a.scene.document.materials)
      for (const f of policies.A.features)
        assert.deepEqual(
          shot.scene.document.features.find((x) => x.id === f.id),
          f,
        )
    }
    assert(!a.scene.document.features.some((f) => f.id === 'lighting.volume'))
    assert(!b.scene.document.features.some((f) => f.id === 'lighting.receivers'))
    assert(virtual.scene.document.features.some((f) => f.id === 'lighting.receivers'))
    for (const phase of ['edit', 'undo'] as const) {
      const f = play(phase)
      const p = project.project(f, policies.V, scan.rasterBindings(f))
      const index = Number(phase === 'edit')
      assert.deepEqual([p.sourceKey, p.viewKey], [expected.source[index], expected.stillView[index]])
      assert.equal(p.stats.rebuilds, 1)
      assert.equal(p.scene.world.meshes, a.scene.world.meshes)
      if (phase === 'undo') assert.deepEqual(p.scene.world.lights, a.scene.world.lights)
      else assert.notDeepEqual(p.scene.world.lights, a.scene.world.lights)
    }
    const refs = observations.reference(v)
    assert.deepEqual(
      refs.map((r) => r.seed),
      [1306, 1879],
    )
    for (const r of refs) {
      const policy = tracing.readPolicy(r.document)
      assert.deepEqual([r.frame, policy?.seed, policy?.spp], [frame, r.seed, 256])
    }
    assert.deepEqual(frame, source)
    console.log(v.id, 'A01 and A/B/V inputs, V edit+undo, R plans checked.')
  } finally {
    project.dispose()
  }
}
