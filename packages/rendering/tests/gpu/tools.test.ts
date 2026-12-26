import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { PNG } from 'pngjs'
import { difference } from '../../tools/images'
import { runOperation, type SavedCapture } from '../../tools/render'

const scene = fileURLToPath(new URL('./foundation.scene.ts', import.meta.url))

for (const backend of ['webgpu', 'webgl2'] as const)
  test(`a scene file is captured and inspected on ${backend}`, async () => {
    const folder = mkdtempSync(join(tmpdir(), 'rendering-'))
    const capture = async (id: string) => {
      const out = join(folder, `${id}.png`)
      const result = await runOperation('capture', { scene, backend, frames: 4, id, out })
      assert.ok(result.ok, JSON.stringify(result))
      const value = result.value as SavedCapture
      const png = PNG.sync.read(readFileSync(value.path))
      assert.deepEqual([png.width, png.height], [640, 360])
      return { value, png }
    }
    try {
      const frame = await capture('frame')
      assert.equal(frame.value.resource, 'display.color')
      // The ball in front of the camera is red.
      const at = (270 * 640 + 317) * 4
      const [r, g] = frame.png.data.subarray(at, at + 3)
      assert.ok(r > g * 2, `${r} ${g}`)
      const normal = await capture('normal')
      assert.equal(normal.value.kind, 'view')
      const depth = await capture('scene.depth')
      assert.ok(depth.value.maximum[0] > 0 && depth.value.maximum[0] < 0.1)
      assert.deepEqual(depth.value.shown, [depth.value.minimum[0], depth.value.maximum[0]])

      const timings = await runOperation('inspect', { scene, backend, topic: 'timings' })
      assert.ok(timings.ok)
      assert.ok((timings.value as { gpu: number }).gpu > 0)
    } finally {
      rmSync(folder, { recursive: true })
    }
  })

test('the example feature draws the same fog on both backends', async () => {
  const example = fileURLToPath(new URL('./example.scene.ts', import.meta.url))
  const folder = mkdtempSync(join(tmpdir(), 'rendering-'))
  try {
    const pictures = []
    for (const [name, file, backend] of [
      ['one', example, 'webgpu'],
      ['two', example, 'webgl2'],
      ['haze', scene, 'webgpu'],
    ]) {
      const out = join(folder, `${name}.png`)
      const result = await runOperation('capture', { scene: file, backend, frames: 4, id: 'frame', out })
      assert.ok(result.ok, JSON.stringify(result))
      const { width, height, data } = PNG.sync.read(readFileSync(out))
      pictures.push({ width, height, channels: 4, data: Float32Array.from(data) })
    }
    const [one, two, haze] = pictures
    const same = difference(one, two, { unit: 1 })
    assert.ok(same.mean < 0.1 && same.p99 <= 1, JSON.stringify(same))
    assert.ok(difference(one, haze, { unit: 1 }).mean > 1)
  } finally {
    rmSync(folder, { recursive: true })
  }
})
