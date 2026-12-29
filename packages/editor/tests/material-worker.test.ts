import assert from 'node:assert/strict'
import test from 'node:test'
import {
  createMaterialGraph,
  type MaterialTool,
  type MaterialToolRequest,
} from '@everlight/rendering/material'
import { functions, functionPalette } from '../../../examples/rendering/materials/recipes'
import { createMaterialPreviewTool, materialTool } from '../../../examples/rendering/materials/tool'

const config = { functions, palette: functionPalette, finish: 'wall' }
async function bake(tool: MaterialTool, request: MaterialToolRequest) {
  const result = await tool(request)
  if (!result.ok) assert.fail(JSON.stringify(result.error))
  return result.value
}

test('editor worker reuses both preview resolutions independently and agrees with direct CPU baking', async () => {
  const graph = createMaterialGraph(config)
  const created = graph.apply([
    { op: 'add', use: 'surface@1', as: 'clay' },
    { op: 'duplicate', as: 'clay', name: 'overlay' },
    {
      op: 'add',
      use: 'coat@1',
      as: 'wall',
      options: { base: { ref: 'clay' }, top: { ref: 'overlay' } },
    },
    { op: 'add', use: 'wet@1', as: 'rain', options: { from: { ref: 'wall' } } },
    { op: 'output', as: 'rain' },
  ])
  assert.ok(created.ok && created.value.valid)
  const preview = createMaterialPreviewTool()
  const base = { action: 'bake', call: [], source: graph.read().source, finish: 'wall' } as const
  for (const rain of [0, 1]) {
    for (const resolution of [32, 112]) {
      const request = { ...base, resolution, inputs: { 'weather.rain': rain } }
      const report = await bake(preview, request)
      const reference = await bake(materialTool, request)
      const stats = report.evaluation as Record<string, number>
      assert.ok(stats.registers > 0 && stats.registers <= 65536)
      if (!rain) assert.ok(stats.common > 0)
      else assert.ok(stats.reused > 0 && stats.pruned > 0 && stats.executed > 0)
      assert.equal(reference.evaluation, undefined)
      assert.equal(report.digest, reference.digest)
      assert.deepEqual(report.planes, reference.planes)
      assert.deepEqual(report.preview, reference.preview)
    }
  }
  const next = graph.apply({ op: 'set', as: 'rain', input: 'porosity', value: 0.2 })
  assert.ok(next.ok && next.value.valid)
  const changed = {
    ...base,
    source: graph.read().source,
    resolution: 112,
    inputs: { 'weather.rain': 1 },
  }
  const replay = await bake(preview, changed)
  assert.ok((replay.evaluation as Record<string, number>).reused > 0)
  assert.deepEqual(replay.planes, (await bake(materialTool, changed)).planes)
  const isolated = await bake(createMaterialPreviewTool(), { ...base, resolution: 32 })
  assert.equal((isolated.evaluation as Record<string, number>).reused, 0)
  assert.equal((await bake(preview, { ...base, resolution: 8 })).evaluation, undefined)
})

test('the worker sends two ordered preview reports and a separate transferable explicit bake', async (t) => {
  const graph = createMaterialGraph(config)
  assert.ok(graph.apply({ op: 'add', use: 'surface@1' }).ok)
  const request = { action: 'bake', call: [], source: graph.read().source, finish: 'wall' } as const
  const responses: {
    final: boolean
    result: {
      ok: boolean
      value: { width: number; preview?: { width: number }; evaluation?: { reused: number } }
    }
    transfer: Transferable[]
  }[] = []
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'self')
  const host = {
    onmessage: undefined as unknown as (event: { data: MaterialToolRequest }) => Promise<void>,
    postMessage(message: (typeof responses)[number], options?: { transfer: Transferable[] }) {
      responses.push({ ...message, transfer: options?.transfer ?? [] })
    },
  }
  Object.defineProperty(globalThis, 'self', { configurable: true, value: host })
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'self', previous)
    else Reflect.deleteProperty(globalThis, 'self')
  })
  await import('../src/material-worker')
  await host.onmessage({ data: request })
  await host.onmessage({ data: request })
  assert.deepEqual(
    responses.map((r) => [r.final, r.result.value.preview?.width]),
    [
      [false, 32],
      [true, 112],
      [false, 32],
      [true, 112],
    ],
  )
  assert.ok(responses.slice(2).every((r) => (r.result.value.evaluation?.reused ?? 0) > 0))
  await host.onmessage({ data: { ...request, resolution: 32 } })
  assert.equal(responses[4].result.value.width, 32)
  assert.equal(responses[4].result.value.evaluation, undefined)
  assert.equal(responses[4].transfer.length, 4)
})
