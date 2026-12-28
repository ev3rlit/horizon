import assert from 'node:assert/strict'
import test from 'node:test'
import { packUniforms, recordingCapabilities, viewLayout } from '../src/backend'
import { bufferUsage, mapRead } from '../src/device/webgpu/flags'
import * as f from '../src/features'
import { render } from '../src/index'
import { cameraValues } from '../src/scene/camera'
import { instanceFlag, sceneBuffers, sceneData } from '../src/scene/layout'
import { boxMesh } from '../src/scene/meshes'
import { createTable } from '../src/scene/table'
import type { Instance } from '../src/scene/types'
import { linkProgram } from '../src/shader/link'
import { packGeometryHierarchy, readGeometryFeedback } from '../src/virtual/hierarchy'
import { createPageSelector } from '../src/virtual/selection'
import type { GeometryPage, GeometryView, VirtualMesh } from '../src/virtual/types'

const page = (id: string, triangles: number, error = 0, ...children: string[]): GeometryPage => ({
  id,
  triangles,
  error,
  children,
  radius: 1,
  center: [0, 0, 0],
  bytes: 128,
  hash: triangles,
})
// Directory order, traversal order, and slot order are all different.
const mesh: VirtualMesh = {
  id: 'rock',
  root: 'rock',
  pages: [
    page('right', 11),
    page('a', 5),
    page('rock', 2, 4, 'left', 'right'),
    page('left', 3, 2, 'a', 'b'),
    page('b', 7),
  ],
}
const place = (id: string, z = -100): Instance => ({
  id,
  mesh: 'rock',
  surface: 'stone',
  position: [0, 0, z],
})

test('preorder threads each placement and links only its resident slots across holes', () => {
  const slots: Record<string, number> = { rock: 4, left: 0, b: 7 }
  const packed = packGeometryHierarchy([mesh], [place('one'), place('two')], (instance, p) =>
    instance.id === 'one' ? slots[p.id] : p.id === 'rock' ? 1 : undefined,
  )
  assert.equal(packed.nodeCount, 10)
  assert.equal(packed.instanceCount, 2)
  assert.deepEqual([...packed.ranges], [0, 5, 5, 10])
  const field = (offset: number) =>
    Array.from({ length: packed.nodeCount }, (_, i) => packed.nodes[i * 12 + offset])
  const missing = 0xffffffff
  assert.deepEqual(field(5), [2, 3, 1, 4, 0, 2, 3, 1, 4, 0])
  assert.deepEqual(field(6), [4, 0, missing, 7, missing, 1, missing, missing, missing, missing])
  assert.deepEqual(field(7), [5, 4, 3, 4, 5, 10, 9, 8, 9, 10])
  assert.deepEqual(field(8), [
    1,
    3,
    missing,
    missing,
    missing,
    missing,
    missing,
    missing,
    missing,
    missing,
  ])
  assert.deepEqual(field(9), [2, 3, 5, 7, 11, 2, 3, 5, 7, 11])
  assert.equal(new Float32Array(packed.nodes.buffer)[4], 4)
  assert.equal(packed.feedbackWords, 4 + mesh.pages.length)
})

test('zero placements still bind safely and no two invocations can write the same scene slot', () => {
  const empty = packGeometryHierarchy([], [], () => undefined)
  assert.equal(empty.nodes.length, 12)
  assert.deepEqual([...empty.ranges], [0, 0])
  assert.throws(() => packGeometryHierarchy([mesh], [place('one')], () => undefined), /pinned proxy/)
  assert.throws(
    () =>
      packGeometryHierarchy([mesh], [place('one'), place('two')], (_, p) =>
        p.id === 'rock' ? 0 : undefined,
      ),
    /shared scene slot/,
  )
  assert.throws(() => packGeometryHierarchy([], [place('one')], () => 0), /Missing virtual mesh/)
})

test('feedback rejects stale or partial results and decodes priorities using the directory and byte offset', () => {
  const words = new Uint32Array(14).subarray(3, 12)
  words.set([9, 1, 27, 11])
  new Float32Array(words.buffer, words.byteOffset, words.length).set([77, 0, 4.125, 2.5, 0], 4)
  assert.equal(readGeometryFeedback(words, mesh.pages, 8), undefined)
  assert.equal(readGeometryFeedback(words.subarray(0, 8), mesh.pages, 9), undefined)
  assert.deepEqual(readGeometryFeedback(words, mesh.pages, 9), {
    demand: new Map([
      ['rock', 4.125],
      ['left', 2.5],
    ]),
    fallbacks: 1,
    selectedTriangles: 27,
    visited: 11,
  })
})

function traversal() {
  const doc = render.define(
    'hierarchy',
    sceneData(),
    f.frame(),
    f.environmentSlots(),
    f.surfaces(),
    f.standardMaterial('stone'),
    f.lightingSlots(),
    f.surfaceShading(),
    f.deferredLighting(),
    f.geometry({ virtual: true, occlusion: false }),
    f.bilinearResolve(),
    f.simpleToneMap(),
    f.present(),
  )
  const plan = render.compile(doc, recordingCapabilities)
  const walk = plan.passes.find((p) => p.pass.id === 'geometry.virtual.traverse')!
  return { plan, walk, linked: linkProgram(walk, 0, plan, 'wgsl') }
}

test('geometry consumes the current GPU cut directly, clearing both outputs before every traversal', () => {
  const { plan, walk, linked } = traversal()
  assert.match(linked.wgsl!.source.code, /value: atomic<u32>/)
  const writes = Object.fromEntries(walk.writes.map((w) => [w.write.as, w.load]))
  assert.deepEqual(writes, { cut: 'clear', feedback: 'clear', history: 'load' })
  const lod = plan.passes.find((p) => p.pass.id === 'geometry.lod')!
  const mask = lod.reads.find((r) => r.read.resource === 'geometry.virtual.active')
  assert.deepEqual(mask?.from, walk.writes.find((w) => w.write.as === 'cut')?.to)
  assert.ok(lod.after.includes(walk.pass.id))
  const copies = plan.passes.flatMap((p) => (p.pass.type === 'readback' ? [p.pass.from] : []))
  assert.deepEqual(
    copies.filter((id) => id.startsWith('geometry.virtual.')),
    ['geometry.virtual.feedback'],
  )
})

// The regular Node suite needs no display. Explicit hardware run from packages/rendering:
// EVERLIGHT_HIERARCHY_GPU=1 node --import tsx --test tests/gpu-hierarchy.test.ts
if (process.env.EVERLIGHT_HIERARCHY_GPU === '1')
  test('WebGPU agrees with the CPU cut for every sibling residency subset, across workgroups and camera history', async () => {
    const { withGpuPage } = await import('./gpu/harness')
    const { linked } = traversal()
    const uniforms = linked.bindings.find((b) => b.kind === 'uniforms')!
    const view: GeometryView = {
      camera: { position: [0, 0, 0], rotation: [0, 0, 0, 1], near: 0.01, fov: Math.PI / 2 },
      size: [200, 200],
    }
    const placements = Array.from({ length: 66 }, (_, i) =>
      place(String(i), i === 64 ? 100 : i === 65 ? -1000 : -100),
    )
    const pages = new Map(mesh.pages.map((p) => [p.id, boxMesh(p.id)]))
    const selectors = placements.map(() => createPageSelector([mesh]))
    const resident = (i: number, id: string) =>
      id === 'rock' || Boolean(i & (1 << ['left', 'right', 'a', 'b'].indexOf(id)))
    const slots = new Map<string, number>()
    const instances = createTable(sceneBuffers.instances)
    instances.resize(1 + placements.length * mesh.pages.length)
    const packed = packGeometryHierarchy([mesh], placements, (instance, p) => {
      const i = Number(instance.id)
      const here = resident(i, p.id)
      if (!here && i % 32 < 16) return undefined
      const slot = slots.size + 1
      slots.set(i + '/' + p.id, slot)
      instances.put(slot, {
        flags: instanceFlag.alive | (here ? instanceFlag.resident : 0),
        scale: 1,
        position: instance.position,
        rowX: [1, 0, 0],
        rowY: [0, 1, 0],
        rowZ: [0, 0, 1],
        random: (i + 1) / 100,
      })
      return slot
    })
    const levels = [1, 2.2, 2.6, -1, 0, 2.2]
    const frames = levels.map((pixels, frame) => {
      const { values, planes } = cameraValues(view.camera, {
        render: view.size,
        output: view.size,
        frame,
        time: 0,
        delta: 1 / 60,
        jitter: false,
        previous: null,
      })
      return {
        view: [...packUniforms(viewLayout, { ...values, historyValid: frame > 0 })],
        params: [
          ...packUniforms(uniforms.layout, {
            pixels,
            count: placements.length,
            epoch: frame + 1,
            planes: planes.flat(),
          }),
        ],
      }
    })
    const data = {
      bufferUsage,
      mapRead,
      shader: linked.wgsl!.source.code,
      entry: linked.wgsl!.entries.compute!,
      frames,
      buffers: [
        frames[0].view.length,
        frames[0].params.length,
        packed.nodes.byteLength,
        packed.ranges.byteLength,
        instances.words().u32.byteLength,
        (1 + slots.size) * 4,
        packed.feedbackWords * 4,
        packed.nodeCount * 8,
      ],
      uploads: [[...packed.nodes], [...packed.ranges], [...instances.words().u32]],
    }
    const results = await withGpuPage({ contents: '', resolveDir: process.cwd() }, (browser) =>
      browser.evaluate(async (input) => {
        const adapter = await navigator.gpu.requestAdapter()
        if (!adapter || adapter.info.isFallbackAdapter)
          throw Error('A hardware WebGPU adapter is required.')
        const device = await adapter.requestDevice()
        try {
          const pipeline = await device.createComputePipelineAsync({
            layout: 'auto',
            compute: {
              module: device.createShaderModule({ code: input.shader }),
              entryPoint: input.entry,
            },
          })
          const buffers = input.buffers.map((size, i) =>
            device.createBuffer({
              size,
              usage:
                (i < 2 ? input.bufferUsage.uniform : input.bufferUsage.storage) |
                input.bufferUsage.copyTarget |
                input.bufferUsage.copySource,
            }),
          )
          const group = device.createBindGroup({
            layout: pipeline.getBindGroupLayout(0),
            entries: buffers.map((buffer, binding) => ({ binding, resource: { buffer } })),
          })
          input.uploads.forEach((array, i) =>
            device.queue.writeBuffer(buffers[i + 2], 0, new Uint32Array(array)),
          )
          const read = device.createBuffer({
            size: buffers[5].size + buffers[6].size,
            usage: input.bufferUsage.copyTarget | input.bufferUsage.mapRead,
          })
          const results: number[][] = []
          for (const frame of input.frames) {
            device.queue.writeBuffer(buffers[0], 0, new Uint8Array(frame.view))
            device.queue.writeBuffer(buffers[1], 0, new Uint8Array(frame.params))
            const encoder = device.createCommandEncoder()
            encoder.clearBuffer(buffers[5])
            encoder.clearBuffer(buffers[6])
            const compute = encoder.beginComputePass()
            compute.setPipeline(pipeline)
            compute.setBindGroup(0, group)
            compute.dispatchWorkgroups(2)
            compute.end()
            encoder.copyBufferToBuffer(buffers[5], 0, read, 0, buffers[5].size)
            encoder.copyBufferToBuffer(buffers[6], 0, read, buffers[5].size, buffers[6].size)
            device.queue.submit([encoder.finish()])
            await read.mapAsync(input.mapRead)
            results.push([...new Uint32Array(read.getMappedRange())])
            read.unmap()
          }
          return results
        } finally {
          device.destroy()
        }
      }, data),
    )
    for (const [frame, result] of results.entries()) {
      const pixels = levels[frame]
      const expected = new Array(slots.size + 1).fill(1)
      expected[0] = 0
      let triangles = 0,
        fallbacks = 0
      const priorities = new Map<string, number>()
      for (const [i, instance] of placements.entries()) {
        const selected = selectors[i](
          [instance],
          [view],
          (id) => (resident(i, id) ? pages.get(id) : undefined),
          pixels < 0 ? Infinity : pixels,
        )
        for (const id of selected.cuts.get(instance.id)!) expected[slots.get(i + '/' + id)!] = 2
        for (const [id, value] of selected.demand)
          priorities.set(id, Math.max(value, priorities.get(id) ?? 0))
        triangles += selected.selectedTriangles
        fallbacks += selected.fallbacks
      }
      assert.deepEqual(result.slice(0, expected.length), expected, 'frame ' + frame)
      const report = readGeometryFeedback(
        new Uint32Array(result.slice(expected.length)),
        mesh.pages,
        frame + 1,
      )!
      assert.equal(report.selectedTriangles, triangles)
      assert.equal(report.fallbacks, fallbacks)
      assert.equal(report.demand.size, priorities.size)
      for (const [id, score] of priorities) assert.ok(Math.abs(report.demand.get(id)! - score) < 1e-5)
      if (pixels < 0) assert.equal(report.visited, placements.length)
      if (pixels === 0) assert.equal(report.visited, packed.nodeCount)
    }
  })
