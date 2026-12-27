import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { tsImport } from 'tsx/esm/api'
import type { PlanReport } from '../packages/rendering/src/index'

const project = new URL('../examples/rendering/', import.meta.url)
const load = (id: string) =>
  tsImport(id, {
    parentURL: import.meta.url,
    tsconfig: fileURLToPath(new URL('tsconfig.json', project)),
  })
const { makeShore } = await load(new URL('water/shore.ts', project).href)
const { render } = await load('@everlight/rendering')
const { createRecordingDevice } = await load('@everlight/rendering/device')

// The catalog's open variant keeps bilinear resolve. Exercise both changes together.
for (const compute of [true, false]) {
  const profile = compute ? 'wgsl-compute' : 'glsl-raster'
  test(`open water and clouds feed temporal resolve without terrain on ${profile}`, (t) => {
    const device = createRecordingDevice({ compute })
    t.after(() => device.dispose())
    const { document } = makeShore({ ground: false, resolve: 'temporal' })
    const plan: PlanReport = render.inspect(render.compile(document, device.capabilities))
    const passes = new Set(plan.passes.map(({ id }) => id))
    for (const id of ['terrain.draw', 'resolve.bilinear']) assert.ok(!passes.has(id), id)
    for (const id of ['cloud.trace', 'temporal.accumulate', 'present.show']) {
      assert.ok(passes.has(id), id)
    }

    const resources = new Map(plan.resources.map((resource) => [resource.id, resource]))
    const color = resources.get('scene.color')
    for (const id of ['water.shade', 'cloud.composite']) assert.ok(color?.producers.includes(id), id)
    assert.ok(resources.get('scene.depth')?.producers.length, 'missing depth without terrain')
    assert.deepEqual(resources.get('scene.reactive')?.producers, ['water.reactive'])
    for (const id of ['scene.color', 'scene.depth', 'scene.reactive']) {
      assert.ok(resources.get(id)?.consumers.includes('temporal.prepare'), id)
    }
    assert.deepEqual(resources.get('scene.resolved')?.producers, ['temporal.sharpen', 'bloom.apply'])
  })
}
