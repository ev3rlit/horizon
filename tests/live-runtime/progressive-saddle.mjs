import { writeFile } from 'node:fs/promises'
import { packModelProject } from 'everlight-engine/authoring'
import assert from 'node:assert/strict'
import { motorcycleProject } from '../../examples/procedural-modeling/motorcycle/design.ts'
import { upholsteredSaddle } from '../../examples/procedural-modeling/motorcycle/upholstery.ts'
import { replaceModelFunction } from 'everlight-engine/modeling'
import { withWorkspace } from './model-browser.mjs'

for (const api of process.argv[2] ? [process.argv[2]] : ['webgpu', 'webgl2']) {
  await withWorkspace(
    'canvas',
    api,
    async ({ page, url, shown, read, source, apply, dir }) => {
      await shown(0)
      await apply({ values: { saddleHeight: 840 } })
      await shown(1)
      await page.goto(url + '&shot=saddle')
      const before = await shown(1, 'original')
      assert.equal(Number(before.placements), 112)
      const src = await source()
      await apply({ source: replaceModelFunction(src, 'parts', 'saddle', upholsteredSaddle()) })
      const after = await shown(2, 'saddle')
      assert.equal(Number(after.placements), 113)
      const changed = await read()
      assert.equal(changed.values.saddleHeight, 840)
      await apply({ history: 'undo' })
      await shown(3)
      assert.equal((await source()).digest, src.digest)
      await apply({ history: 'redo' })
      await shown(4)
      assert.equal((await source()).digest, changed.digest)
      const packed = packModelProject(await source())
      assert.ok(packed.ok)
      await writeFile(dir + '/ember-saddle.model.package', packed.value)
      await page.goto(url)
      await shown(4, 'bike')
    },
    {
      dir: 'artifacts/live-runtime/ember-saddle-' + api,
      host: { model: 'ember', project: motorcycleProject('finish') },
    },
  )
}
