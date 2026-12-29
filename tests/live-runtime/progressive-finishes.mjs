import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { PNG } from 'pngjs'
import { compare } from '../pixels.mjs'
import { replaceModelFunction } from 'everlight-engine/modeling'
import { motorcycleProject } from '../../examples/procedural-modeling/motorcycle/design.ts'
import { upholsteredSaddle } from '../../examples/procedural-modeling/motorcycle/upholstery.ts'
import { withWorkspace } from './model-browser.mjs'

// In the fixed 1920 × 1080 lamp shot this strip crosses the light guide twice
// and both halves of the projector, separated by the horizontal guard.
function lampEdges(image) {
  const { width, height, data } = PNG.sync.read(image)
  assert.deepEqual([width, height], [1920, 1080])
  const edges = []
  let bright = false
  for (let y = 55; y < 880; y++) {
    let green = 0
    for (let x = 975; x < 1025; x++) green += data[(y * width + x) * 4 + 1]
    const lit = green > 140 * 50
    if (lit !== bright) edges.push(y)
    bright = lit
  }
  assert.equal(edges.length, 8, JSON.stringify(edges))
  return edges
}

for (const api of process.argv[2] ? [process.argv[2]] : ['webgpu', 'webgl2']) {
  await withWorkspace(
    'canvas',
    api,
    async ({ page, url, shown, read, source, apply, dir }) => {
      await shown(0)
      await apply({ values: { saddleHeight: 840 } })
      await shown(1)
      await apply({
        source: replaceModelFunction(await source(), 'parts', 'saddle', upholsteredSaddle()),
      })
      const bike = await shown(2, 'bike')
      assert.equal(Number(bike.placements), 113)
      const before = await read()
      for (const shot of ['engine', 'tank', 'front', 'wheel', 'dials', 'exhaust', 'lamp']) {
        await page.goto(url + '&shot=' + shot)
        const frame = await shown(2, shot)
        assert.equal(frame.placements, bike.placements)
        assert.equal(frame.adapter, bike.adapter)
      }
      const after = await read()
      assert.equal(after.values.saddleHeight, 840)
      assert.equal(after.digest, before.digest)

      // Keep the camera still. The light guide tracks its own geometry through an edit and undo.
      const lamp = await readFile(dir + '/lamp.png')
      await apply({ values: { lampHeight: 865 } })
      await shown(3, 'raised')
      const original = lampEdges(lamp)
      const raised = lampEdges(await readFile(dir + '/raised.png'))
      assert.ok(raised.every((y, i) => original[i] - y > 150 && original[i] - y < 180))
      await apply({ history: 'undo' })
      await shown(4, 'restored')
      assert.equal((await read()).digest, before.digest)
      const restored = lampEdges(await readFile(dir + '/restored.png'))
      assert.ok(restored.every((y, i) => Math.abs(original[i] - y) <= 1))

      // Compare the whole frame with identical temporal history on both sides.
      await page.reload()
      await shown(4, 'reopened')
      compare(lamp, await readFile(dir + '/reopened.png'))
    },
    {
      dir: 'artifacts/live-runtime/ember-studio-' + api,
      host: { model: 'ember', project: motorcycleProject('finish') },
    },
  )
}
