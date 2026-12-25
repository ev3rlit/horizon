import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { mountScene } from '../../packages/scene/src/scene'
import { createRun, step } from './game'
import { grove } from './geometry'

function signature(geometry: {
  getAttribute(name: string): { array: ArrayLike<number>; count: number }
}) {
  const hash = createHash('sha256')
  for (const key of ['position', 'normal', 'color']) {
    const a = geometry.getAttribute(key)
    const bytes = Buffer.alloc(a.count * 3 * 4)
    for (let i = 0; i < a.count * 3; i++) {
      const v = a.array[i]
      // Ignore only signed zeros and round-off at the origin from the old Euler conversion.
      bytes.writeFloatLE(Math.abs(v) < 1e-10 ? 0 : v, 4 * i)
    }
    hash.update(bytes)
  }
  return { vertices: geometry.getAttribute('position').count, digest: hash.digest('hex') }
}
test('the original character parts and forest batches retain their positions, normals and linear colors', () => {
  const actual: Record<string, ReturnType<typeof signature>> = {}
  const { plan, assets } = grove()
  const stage = mountScene(plan, assets)
  const expected = JSON.parse(readFileSync(new URL('./meshes.json', import.meta.url), 'utf8'))
  try {
    for (const name of Object.keys(expected)) {
      const obj = stage.object(name)
      assert.ok('geometry' in obj)
      actual[name] = signature(obj.geometry as Parameters<typeof signature>[0])
    }
    assert.deepEqual(actual, expected)
  } finally {
    stage.dispose()
  }
})

test('the camera, sunlight and fox follow the simulation across a restart', () => {
  const { plan, assets, update } = grove()
  const stage = mountScene(plan, assets)
  try {
    for (const moving of [true, false]) {
      const s = createRun()
      if (moving) step(s, { x: 1, z: 0, dash: false })
      update(stage.state, s.hero)
      stage.sync(s.stats.run, s.frame / 60)
      const input = (name: string) =>
        stage.state.uniforms[
          plan.uniforms.findIndex((row) => row.shader === 'bend' && row.item.name === name)
        ]
      assert.deepEqual([...input('fox')], [Math.fround(s.hero.x), Math.fround(s.hero.z)])
      assert.equal(input('wind')[0], Math.fround(s.frame / 60))
      const follow = stage.object('follow')
      assert.deepEqual(follow.position.toArray(), [s.hero.x, 0, s.hero.z])
      for (const id of ['hero', 'sun', 'lens']) assert.equal(stage.object(id).parent, follow)
      assert.equal(stage.object('hero').rotation.y, moving ? Math.PI / 2 : 0.34)
      assert.equal(s.hero.walking, moving)
      assert.ok(stage.state.batches.some((b) => b && b.count > 0))
    }
  } finally {
    stage.dispose()
  }
})
