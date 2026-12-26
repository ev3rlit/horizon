import assert from 'node:assert/strict'
import test from 'node:test'
import { PNG } from 'pngjs'
import { preview } from '../../../packages/reference/src/film.js'
import { changedPixels } from './compare.js'
import { frame, geometry, render } from './studio.js'
import { project, openProject } from './project.js'
import { box } from './kit.js'

test('Count each changed pixel once, ignoring alpha and RGB variation below 8', () => {
  const a = new PNG({ width: 3, height: 1 })
  a.data.fill(0)
  const b = new PNG({ width: 3, height: 1 })
  b.data.set([7, 7, 7, 255, 0, 8, 0, 0, 8, 9, 10, 0])
  assert.equal(changedPixels(a, b), 2)
  assert.equal(changedPixels(b, a), 2)
  assert.throws(() => changedPixels(a, new PNG({ width: 1, height: 3 })))
})

test('Paired previews keep the camera fixed when the object moves', () => {
  function view(x: number) {
    const { artifact } = openProject(project('sample', [box('body', [1, 1, 1], '#d82b32', [x, 0.5, 0])]))
    return geometry(artifact)
  }
  const left = view(-1),
    right = view(1)
  const camera = frame([left, right], [0, 0.2, 1])
  const image = (model: typeof left) => PNG.sync.read(preview(render(model, camera, 48, 1)))
  const a = image(left),
    b = image(right)
  assert.equal(changedPixels(a, image(left)), 0)
  assert.ok(changedPixels(a, b) > 100)
  function red(p: PNG, x: number) {
    const i = 4 * (24 * p.width + x)
    return p.data[i] > p.data[i + 1] + 40
  }
  assert.deepEqual([red(a, 12), red(a, 36), red(b, 12), red(b, 36)], [true, false, false, true])
})
