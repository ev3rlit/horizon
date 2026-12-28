import { test } from 'node:test'
import assert from 'node:assert/strict'
import { evidence } from './fixtures/api-evidence.js'

test('E1: observed plans, two submissions and expected rejections survive the real CLI', async (t) => {
  const { query, checks } = evidence(t)
  const scenes = ['passage', 'rendering/water/calm', 'rendering/water/shore']
  const wanted = checks.filter((c) => scenes.includes(c.example))
  assert.equal(wanted.length, 18)
  const names = [...new Set(wanted.map((c) => c.example + '@' + c.variant))]
  const { items, index } = await query('describe', 'example', names.join(','))
  assert.equal(index.schemaVersion, 3)
  assert.equal(items.length, names.length)
  let rejected = 0,
    submitted = 0
  for (const item of items) {
    const rows = wanted.filter((c) => c.example === item.id && c.variant === item.variant)
    assert.equal(item.checks.length, rows.length)
    for (const { scope, profile, checkId, result } of rows) {
      const actual = item.checks.find(
        (c: (typeof rows)[number]) => c.scope === scope && c.profile === profile,
      )
      assert.ok(result)
      assert.equal(actual.checkId, checkId)
      assert.equal(actual.basis, 'index')
      assert.equal(actual.status, 'matched')
      assert.deepEqual(actual.changed, [])
      assert.deepEqual(actual.artifact, result.artifact)
      assert.deepEqual(actual.observed, result.observed)
      const { outcome, facts } = result.observed
      if (scope === 'recording') {
        submitted++
        assert.equal(outcome, 'submitted')
        assert.equal(facts.find((f) => f.id === 'submitted')?.value, 2)
        assert.ok((facts.find((f) => f.id === 'ran')!.value as string[]).includes('temporal.sharpen'))
      } else if (outcome === 'rejected') {
        rejected++
        const codes: Record<string, string> = {
          both: 'render.ambiguousOrder',
          temporal: 'render.unknownModule',
          'frame-temporal': 'render.missingProducer',
        }
        assert.equal(facts[0].id, codes[item.variant])
        assert.equal(
          facts.some((f) => f.id === 'passes'),
          false,
        )
      } else {
        assert.equal(outcome, 'compiled')
        const passes = facts.find((f) => f.id === 'passes')?.value as string[]
        assert.ok(passes.length > 0)
        if (item.id.endsWith('/calm')) {
          assert.ok(!passes.includes('terrain.draw'))
          const depth = facts.find((f) => f.id === 'scene.depth')!.value as { producers: string[] }
          assert.deepEqual(
            depth.producers,
            profile === 'wgsl-compute' ? ['geometry.drawEarly', 'geometry.drawLate'] : ['geometry.draw'],
          )
          assert.ok(
            item.calls.some(
              (c: { api: string; state: string }) =>
                c.api.endsWith('#terrain') && c.state === 'excluded',
            ),
          )
        }
      }
    }
  }
  assert.equal(rejected, 6)
  assert.equal(submitted, 2)
})
