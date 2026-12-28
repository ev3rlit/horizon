import assert from 'node:assert/strict'
import { test } from 'node:test'
import { evidence } from './fixtures/api-evidence.js'

test('E4: discover the live vegetation composition and distinguish its two-frame recordings', async (t) => {
  const { query, checks } = evidence(t)
  const id = 'vast-wilderness'
  const found = await query('find', 'example', 'dense vegetation')
  assert.equal(found.items[0].id, id)
  const labels = [
    'default',
    'ground',
    'forest',
    'hills',
    'aerial',
    'flight',
    'wildflowers',
    'edge',
    'leaves',
  ]
  const names = [...labels, 'base', 'extreme']
  assert.deepEqual(found.items[0].variants.toSorted(), names.toSorted())
  const { items } = await query('describe', 'example', names.map((s) => id + '@' + s).join(','))
  assert.equal(items.length, names.length)
  const [scene] = items
  assert.equal(scene.entry, 'examples/rendering/meadow/wilderness.ts')
  assert.equal(scene.export, 'wilderness')
  assert.ok(scene.guideRefs.includes('rendering/wilderness#instances'))
  for (const [api, source] of [
    ['@everlight/rendering/host#createRenderer', 'wilderness.ts'],
    ['@everlight/rendering/host#farSpace.changedWords', 'patches.ts'],
    ['@everlight/rendering/features#farSurface.white', 'germination.ts'],
    ['@everlight/rendering/features#farSurface.farSurfaceShader', 'scene.ts'],
  ]) {
    const byApi = await query('find', 'example', '--api', api)
    assert.ok(
      byApi.items.some((row: { id: string }) => row.id === id),
      api,
    )
    assert.ok(
      scene.calls.some(
        (c: { api: string; at: { file: string } }) =>
          c.api === api && c.at.file === 'examples/rendering/meadow/' + source,
      ),
      api,
    )
  }

  const runs = checks.filter((c) => c.example === id)
  assert.equal(runs.length, names.length + 2)
  const meadow = new Map<number, number>()
  for (const item of items) {
    const shot = Math.max(1, labels.indexOf(item.variant) + 1)
    const reach = item.variant === 'base' ? 1 : item.variant === 'extreme' ? 8 : 2
    const profiles = shot === 3 || reach === 8 ? ['glsl-4k', 'wgsl-4k'] : ['wgsl-4k']
    assert.deepEqual(item.checks.map((c: { profile: string }) => c.profile).sort(), profiles)
    for (const check of item.checks) {
      const run = runs.find((c) => c.variant === item.variant && c.profile === check.profile)
      assert.ok(run?.result)
      assert.equal(check.status, 'matched')
      assert.equal(check.scope, 'recording')
      assert.equal(check.observed.outcome, 'submitted')
      assert.deepEqual(check.artifact, run.result.artifact)
      assert.deepEqual(check.observed, run.result.observed)
      const fact = (id: string) => check.observed.facts.find((f: { id: string }) => f.id === id).value
      assert.equal(fact('submitted'), 2)
      assert.deepEqual(fact('size'), [3840, 2160])
      assert.equal(fact('input').preload, false)
      assert.equal(fact('input').view, shot)
      assert.equal(fact('input').reach, reach)
      assert.equal(fact('trees'), 101023)
      const first = fact('frame-0')
      const next = fact('frame-1')
      assert.ok(first.cellBytes > 0)
      assert.equal(next.cellBytes > 0, shot === 6)
      if (shot === 6) assert.notDeepEqual(next.position, first.position)
      if (shot === 3 || shot === 9) assert.ok(next.visibleLeaves > 0)
      if (shot === 1 && check.profile === 'wgsl-4k') meadow.set(reach, next.candidates)
      if (reach === 8) {
        assert.equal(fact('ran').includes('screened'), check.profile === 'wgsl-4k')
        assert.equal(fact('ran').includes('filaments'), check.profile === 'glsl-4k')
      }
    }
  }
  assert.ok(meadow.get(1)! < meadow.get(2)! && meadow.get(2)! < meadow.get(8)!)
})
