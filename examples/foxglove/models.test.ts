import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { InstancedMesh, Scene, type BufferGeometry } from 'three'
import { fox, monsters, wing } from './models'
import { forest } from './forest'
import { bake } from './geometry'

function signature(geometry: BufferGeometry) {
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
  for (const [name, parts] of Object.entries({ ...fox, ...monsters, wing }))
    actual[name] = signature(bake(parts))
  const scene = new Scene()
  forest(scene)
  let index = 0
  for (const obj of scene.children)
    if (obj instanceof InstancedMesh) actual['forest' + index++] = signature(obj.geometry)
  assert.deepEqual(actual, JSON.parse(readFileSync(new URL('./meshes.json', import.meta.url), 'utf8')))
})
