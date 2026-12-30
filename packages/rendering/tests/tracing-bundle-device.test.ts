import assert from 'node:assert/strict'
import { test } from 'node:test'
import { standardMaterial } from '../src/features'
import { sheetMesh } from '../src/host'
import { freezeFrame } from '../src/offline'
import { render } from '../src/render'
import { driver } from '../src/tracing/device'
import { createPacker } from '../src/tracing/packing'
import type { Batch, Usage } from '../src/tracing/types'

// Command recorder only. Delay all reads of uniforms until submit, as a
// driver would. Echo each request in the output to detect aliasing or overlap.
test('offline passes share one map with distinct uniforms, including a short edge tile', async () => {
  const memory = new Set<Uint8Array>()
  let submissions = 0,
    reads = 0,
    unmaps = 0
  const gpu = driver({
    limits: new Proxy({}, { get: () => 1 << 26 }),
    lost: new Promise(() => {}),
    pushErrorScope() {},
    popErrorScope() {},
    createBindGroupLayout() {},
    createPipelineLayout() {},
    createShaderModule: ({ label }: { label: string }) => ({
      label,
      getCompilationInfo: () => ({ messages: [] }),
    }),
    createComputePipelineAsync: ({ compute }: { compute: { module: { label: string } } }) =>
      compute.module.label,
    createBindGroup: ({ entries }: { entries: { resource: { buffer: Uint8Array } }[] }) =>
      entries.map((e) => e.resource.buffer),
    createBuffer({ size, mappedAtCreation }: { size: number; mappedAtCreation: boolean }) {
      const b = new Uint8Array(size)
      memory.add(b)
      return Object.assign(b, {
        size,
        getMappedRange: (_offset: number, length?: number) =>
          length ? b.buffer.slice(0, length) : b.buffer,
        mapAsync() {
          reads++
        },
        unmap() {
          if (!mappedAtCreation) unmaps++
        },
        destroy() {
          memory.delete(b)
        },
      })
    },
    queue: {
      writeBuffer(
        buffer: Uint8Array,
        offset: number,
        data: Uint32Array | ArrayBuffer,
        start = 0,
        size?: number,
      ) {
        buffer.set(
          data instanceof ArrayBuffer ? new Uint8Array(data, start, size) : new Uint8Array(data.buffer),
          offset,
        )
      },
      submit([ops]: Array<(() => void)[]>) {
        submissions++
        for (const op of ops) op()
      },
    },
    createCommandEncoder() {
      const ops: (() => void)[] = []
      return {
        beginComputePass() {
          let buffers: Uint8Array[], label: string
          return {
            setPipeline(name: string) {
              label = name
            },
            setBindGroup(_: number, b: Uint8Array[]) {
              buffers = b
            },
            dispatchWorkgroups(x: number, y: number) {
              ops.push(() => {
                const input = new Uint32Array(buffers[2].buffer)
                assert.equal(x, Math.ceil(input[2] / 8))
                assert.equal(y, Math.ceil(input[3] / 8))
                const data = new Float32Array(buffers[3].buffer)
                data.set(input)
                data[8] = +(label === 'trace.guides')
              })
            },
            end() {},
          }
        },
        copyBufferToBuffer(a: Uint8Array, src: number, b: Uint8Array, dst: number, size: number) {
          ops.push(() => b.set(a.subarray(src, src + size), dst))
        },
        finish: () => ops,
      }
    },
  } as unknown as GPUDevice)
  const packed = createPacker().pack(
    freezeFrame(
      {
        camera: { position: [0, 0, 12], rotation: [0, 0, 0, 1], near: 0.05, fov: 0.8 },
        size: [130, 2],
        document: render.define('test.bundle', standardMaterial('gray')),
        world: {
          id: 'plates',
          revision: 0,
          textures: [],
          lights: [],
          environment: {},
          meshes: [sheetMesh('plate', { columns: 1, rows: 1, at: (u, v) => [u, v, 0] })],
          surfaces: [{ id: 'metal', program: 'gray' }],
          instances: [{ id: 'panel', mesh: 'plate', surface: 'metal', position: [0, 0, 0] }],
        },
      },
      { time: 0 },
    ),
  )
  const stats: Usage = { uploads: 0, submissions: 0, bytes: 0, builds: 0, triangles: 0 }
  await gpu.bind(packed, stats, 'resident')
  assert.equal(memory.size, 2)
  assert(gpu.computeInputs?.().geometry)
  const dispatch = await gpu.bind(packed, stats)
  assert(dispatch.bundle)
  const requests: Batch[] = [
    [0, 4, 4],
    [0, 8, 8],
    [128, 0, 0],
    [128, 0, 1],
  ].map(([x, first, count]) => ({
    tile: { x, y: 0, width: x ? 2 : 128, height: 2 },
    first,
    count,
    seed: 17,
    maxBounces: 3,
    guides: count === 0,
  }))
  const result = await dispatch.bundle(requests)
  assert.deepEqual(
    [submissions, reads, unmaps, stats.submissions, stats.readbacks, stats.dispatches],
    [1, 1, 1, 1, 1, 4],
  )
  for (const [i, { tile: t, first, count, guides }] of requests.entries()) {
    assert.equal(result[i].length, t.width * t.height * 16)
    assert.deepEqual(
      [...result[i].subarray(0, 9)],
      [t.x, t.y, t.width, t.height, first, count, 3, 17, +guides],
    )
  }
  await assert.rejects(dispatch.bundle([...requests, requests[0]]))
  assert.equal(submissions, 1)
  assert.deepEqual(await dispatch(requests[0]), result[0])
  assert.equal(
    stats.bytes,
    [...memory].reduce((sum, b) => sum + b.byteLength, 0),
  )
  gpu.dispose()
  assert.equal(memory.size, 0)
})
