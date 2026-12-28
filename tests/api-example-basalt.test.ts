import assert from 'node:assert/strict'
import { test } from 'node:test'
import { evidence } from './fixtures/api-evidence.js'

test('D22: find the live composition and compare stationary, turning and crossing uploads', async (t) => {
  const { query, checks } = evidence(t)
  const id = 'basalt-reach'
  const names = ['default', 'turn', 'crossing']
  const found = await query('find', 'example', 'silvergrass')
  assert.equal(found.items[0].id, id)
  assert.deepEqual(found.items[0].variants.toSorted(), names.toSorted())
  const { items } = await query('describe', 'example', names.map((s) => id + '@' + s).join(','))
  assert.deepEqual(items.map((item: { variant: string }) => item.variant).sort(), names.toSorted())
  const [scene] = items
  assert.equal(scene.entry, 'examples/rendering/basalt/scene.ts')
  assert.equal(scene.export, 'basalt')
  for (const section of ['composition', 'slots'])
    assert.ok(scene.guideRefs.includes('rendering/basalt#' + section))
  for (const [api, source] of [
    ['@everlight/rendering/host#createRenderer', 'scene.ts'],
    ['@everlight/rendering/host#farSpace.changedWords', 'residency.ts'],
    ['@everlight/rendering/features#farSurface.white', 'geometry.ts'],
  ]) {
    const byApi = await query('find', 'example', '--api', api)
    assert.ok(
      byApi.items.some((row: { id: string }) => row.id === id),
      api,
    )
    assert.ok(
      scene.calls.some(
        (c: { api: string; at: { file: string } }) =>
          c.api === api && c.at.file === 'examples/rendering/basalt/' + source,
      ),
      api,
    )
  }

  // Besides static call sites, verify that the guide's public host method paths
  // still resolve when the type is reached through a different package first.
  const host = '@everlight/rendering/host#HostContext.'
  const methods = ['generation', 'afterSubmit', 'writeBuffer', 'writeTexture']
  const { items: details } = await query('describe', 'api', methods.map((m) => host + m).join(','))
  for (const method of methods) {
    const api = details.find((entry: { id: string }) => entry.id === host + method)
    assert.ok(api?.summary, method)
    assert.ok(
      api.guideRefs.includes(
        'rendering/basalt#' + (method === 'writeTexture' ? 'composition' : 'slots'),
      ),
    )
    assert.ok(api.exampleRefs.includes(id), method)
  }

  const runs = checks.filter((c) => c.example === id)
  assert.equal(runs.length, 6)
  for (const item of items) {
    assert.deepEqual(item.checks.map((c: { profile: string }) => c.profile).sort(), [
      'glsl-4k',
      'wgsl-4k',
    ])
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
      assert.deepEqual(fact('survey'), { rocks: 497155, clumps: 234716, plumes: 1643012 })
      const input = fact('input')
      assert.equal(input.preload, false)
      const first = fact('frame-0')
      const next = fact('frame-1')
      assert.equal(first.rootWrites, 4)
      assert.equal(first.rootBytes, first.visibleBytes)
      for (const frame of [first, next]) assert.equal(frame.visibleBytes, frame.instances * 32)
      const uploads = [next.instances, next.rootWrites, next.rootBytes]
      if (item.variant === 'default') {
        assert.equal(input.view, 1)
        assert.deepEqual(input.times, [0, 1 / 60])
        assert.deepEqual(input.wind, [true, false])
        assert.deepEqual(input.heightScale, [1, 0.65])
        assert.deepEqual(next.position, first.position)
        assert.equal(next.yaw, first.yaw)
        assert.equal(next.instances, first.instances)
        assert.deepEqual(uploads, [58594, 0, 0])
      } else if (item.variant === 'turn') {
        assert.deepEqual(input.times, [0, 0])
        assert.deepEqual(next.position, first.position)
        assert.deepEqual([first.position[0], first.position[2]], [0, 0])
        assert.deepEqual([first.yaw, next.yaw], [0, 0.04])
        assert.deepEqual(uploads, [68690, 14, 89600])
      } else {
        assert.equal(input.view, 4)
        assert.deepEqual(input.times, [5, 17])
        assert.ok(first.position[2] - next.position[2] > 20)
        assert.deepEqual(uploads, [52704, 18, 901856])
      }
    }
  }
})
