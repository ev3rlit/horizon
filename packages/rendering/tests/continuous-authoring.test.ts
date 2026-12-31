import assert from 'node:assert/strict'
import test from 'node:test'
import { createRecordingDevice, type RecordingDevice } from '../src/device/recording'
import type { PipelineDescription } from '../src/device/types'
import { boxMesh, vertexUsage, type RenderView } from '../src/host'
import { render } from '../src/index'
import { basic, output, run, setup, world } from './host-kit'

const sharedVertices = { scope: 'facility', quality: 'full' }
const scene = (id: string, mm = 2400, revision = 1) =>
  world(id, { revision, meshes: [boxMesh('box', [mm / 1000, 1, 1])] })
const vertexWrites = (d: RecordingDevice) =>
  d.commands.filter((c) => c.kind === 'writeBuffer' && c.buffer.includes('scene.vertices'))
const rendered = (v: RenderView, d: RecordingDevice) => {
  run(v)
  const last = d.commands.findLast((c) => c.kind === 'raster' && c.label === 'geometry.draw')
  assert.ok(last?.kind === 'raster')
  assert.ok(last.batches[0].vertices[0])
  return last.batches[0].vertices[0]
}
test('T02 | identical uploads share across branches, then a private vertex update detaches only B', async () => {
  const { view, device, renderer } = setup({ sharedVertices })
  const a = await view({ id: 'front', world: scene('A') })
  const v1 = rendered(a, device)
  const side = await view({ id: 'side', world: scene('A') })
  const b = await view({ id: 'edit', world: scene('B') })
  assert.equal(rendered(side, device), v1)
  assert.equal(rendered(b, device), v1)
  assert.equal(vertexWrites(device).length, 1)
  assert.equal(vertexUsage(device).bindings, 2)
  await b.update({ world: scene('B', 4800, 2) })
  const v2 = rendered(b, device)
  assert.notEqual(v1, v2)
  assert.equal(rendered(a, device), v1)
  assert.equal(rendered(side, device), v1)
  assert.equal(vertexWrites(device).length, 2)
  await b.update({ world: scene('B', 2400, 3) })
  assert.equal(rendered(b, device), v1)
  assert.equal(vertexWrites(device).length, 2)
  const other = setup({ sharedVertices })
  run(await other.view({ world: scene('A') }))
  assert.equal(vertexWrites(other.device).length, 1)
  other.renderer.dispose()
  renderer.dispose()
  await new Promise((resolve) => setImmediate(resolve))
  assert.deepEqual(device.live, [])
})

test('T03 | every close order keeps the shared vertex buffer until the last submission completes', async () => {
  for (const order of ['012', '021', '102', '120', '201', '210']) {
    const d = createRecordingDevice()
    const { promise, resolve } = Promise.withResolvers<void>()
    const device: RecordingDevice = Object.create(d, { idle: { value: () => promise } })
    const { view, renderer } = setup({ sharedVertices, device })
    const views = await Promise.all(['A', 'B', 'preview'].map((id) => view({ id, world: scene(id) })))
    const names = new Set(views.map((v) => rendered(v, d)))
    assert.equal(names.size, 1)
    const [id] = names
    const closed = new Set<number>()
    for (const n of order) {
      const item = Number(n)
      views[item].dispose()
      views[item].dispose()
      closed.add(item)
      views.forEach((v, i) => {
        if (!closed.has(i)) assert.equal(rendered(v, d), id)
      })
      assert.equal(vertexUsage(device).returned, closed.size)
      assert.ok(d.live.includes(id))
    }
    renderer.dispose()
    await new Promise((r) => setImmediate(r))
    assert.equal(vertexUsage(device).freed, 0)
    assert.ok(vertexUsage(device).pendingBytes > 0)
    assert.deepEqual(d.live, [id])
    resolve()
    await new Promise((r) => setImmediate(r))
    assert.equal(vertexUsage(device).freed, 1)
    assert.equal(vertexUsage(device).pendingBytes, 0)
    assert.deepEqual(d.live, [])
  }
})

test('X03 | a late plan cannot replace the newest one, device loss returns old bindings once', async (t) => {
  const original = createRecordingDevice(),
    replacement = createRecordingDevice()
  const gate = Promise.withResolvers<void>()
  let slow = false,
    blocked = 0
  const device: RecordingDevice = Object.create(original, {
    createPipeline: {
      value: async (desc: PipelineDescription) => {
        if (slow) {
          blocked++
          await gate.promise
        }
        return original.createPipeline(desc)
      },
    },
  })
  const { view, renderer } = setup({ sharedVertices, device, recover: async () => replacement })
  const v = await view()
  run(v)
  const change = (id: string, scale: number) =>
    v.update({ document: render.define(id, basic, render.override(output('scene.resolved', scale))) })
  slow = true
  const older = change('first', 0.33)
  // Avoid source extraction for each expected failed poll in transpiled TS on Node 22.
  await t.waitFor(() => assert.ok(blocked > 0, 'The first pipeline has not entered the gate yet'))
  slow = false
  await change('second', 0.47)
  run(v)
  assert.equal(v.plan.document.id, 'second')
  gate.resolve()
  await older
  run(v)
  assert.equal(v.plan.document.id, 'second')
  assert.equal(v.deviceGeneration, 1)
  original.lose('reset')
  await t.waitFor(() => {
    assert.equal(v.deviceGeneration, 2)
    assert.equal(v.plan.document.id, 'second')
  })
  run(v)
  assert.equal(vertexUsage(device).returned, 1)
  assert.equal(vertexUsage(device).bindings, 0)
  assert.equal(vertexUsage(replacement).bindings, 1)
  assert.equal(vertexWrites(replacement).length, 1)
  renderer.dispose()
  await new Promise((r) => setImmediate(r))
  assert.equal(vertexUsage(device).returned, 1)
  assert.equal(vertexUsage(replacement).freed, 1)
})

test('T25 | 1,000 edits return vertex bindings and recorded GPU handles to the visible view', async () => {
  const { device, view, renderer } = setup({ sharedVertices })
  const a = await view({ id: 'A', world: scene('A') })
  const held = rendered(a, device)
  const baseline = [...device.live]
  for (let i = 0; i < 1000; i++) {
    const b = await view({ id: 'B', world: scene('B') })
    assert.equal(rendered(b, device), held)
    await b.update({ world: scene('B', 4800, 2) })
    assert.notEqual(rendered(b, device), held)
    if (i % 2 === 0) assert.equal(rendered(a, device), held)
    b.dispose()
    if (i % 2 !== 0) assert.equal(rendered(a, device), held)
    await new Promise((r) => setImmediate(r))
    const stats = vertexUsage(device)
    assert.equal(stats.bindings, 1)
    assert.equal(stats.pendingBytes, 0)
    assert.deepEqual(device.live, baseline)
    device.clear()
  }
  renderer.dispose()
  await new Promise((r) => setImmediate(r))
  const stats = vertexUsage(device)
  assert.equal(stats.freed, 1001)
  assert.equal(stats.returned, 2001)
  assert.equal(stats.bindings, 0)
  assert.equal(stats.pendingBytes, 0)
  assert.deepEqual(device.live, [])
})

test('T02 | compatible renderers on one device retain a stream across renderer disposal', async () => {
  const device = createRecordingDevice()
  const mounts = await Promise.all(
    [
      sharedVertices,
      sharedVertices,
      { ...sharedVertices, scope: 'visitor' },
      { ...sharedVertices, quality: 'low' },
    ].map(async (policy, i) => {
      const { renderer, view } = setup({ device, sharedVertices: policy })
      const output = await view({ world: scene('room' + i) })
      return { renderer, output, id: rendered(output, device) }
    }),
  )
  const [a, b, visitor, low] = mounts
  assert.equal(a.id, b.id)
  assert.notEqual(a.id, visitor.id)
  assert.notEqual(a.id, low.id)
  assert.equal(vertexWrites(device).length, 3)
  a.renderer.dispose()
  assert.equal(rendered(b.output, device), a.id)
  for (const mount of mounts) mount.renderer.dispose()
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(vertexUsage(device).freed, 3)
  assert.deepEqual(device.live, [])
})

test('T03 | the physical byte ceiling includes versions waiting on an idle fence', async () => {
  const d = createRecordingDevice()
  const gate = Promise.withResolvers<void>()
  const device: RecordingDevice = Object.create(d, { idle: { value: () => gate.promise } })
  const original = setup({ sharedVertices, device })
  run(await original.view({ world: scene('A') }))
  const limit = vertexUsage(device).bytes
  assert.ok(limit > 0)
  const background = setup({ sharedVertices: { ...sharedVertices, maxBytes: limit }, device })
  const b = await background.view({ world: scene('B') })
  run(b)
  assert.equal(vertexWrites(d).length, 1)
  original.renderer.dispose()
  b.dispose()
  assert.equal(vertexUsage(device).pendingBytes, limit)
  const next = await background.view({ id: 'wider', world: scene('C', 4800) })
  assert.throws(() => run(next), /budget/)
  assert.equal(vertexWrites(d).length, 1)
  gate.resolve()
  await new Promise((r) => setImmediate(r))
  run(next)
  assert.equal(vertexWrites(d).length, 2)
  background.renderer.dispose()
  await new Promise((r) => setImmediate(r))
  assert.deepEqual(d.live, [])
})
