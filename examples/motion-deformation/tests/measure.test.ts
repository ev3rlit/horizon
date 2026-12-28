import { test } from 'node:test'
import assert from 'node:assert/strict'
import { bufferBytes, measure, type Trace } from '../src/measure'
import type { WebGPURenderer } from 'three/webgpu'

test('P5 | submitted bytes account for offsets, element width, DataView, allocations and explicit empty writes', () => {
  const vertices = new Float32Array(16)
  assert.equal(bufferBytes(vertices, 1, 3), 12)
  assert.equal(bufferBytes(vertices, 3), 52)
  assert.equal(bufferBytes(vertices, 4, 0, true), 48)
  assert.equal(bufferBytes(vertices, 4, 0, false), 0)
  assert.equal(bufferBytes(new DataView(vertices.buffer, 8, 32), 5, 7), 7)
  assert.equal(bufferBytes(4096), 0)
})
test('P5 | diagnostic observer counts only this context and releases its hooks', () => {
  const trace: Trace = { simulation: [], frames: [], query: '', released: false, stops: 0 }
  const original = (..._input: unknown[]) => undefined
  const queue = { writeBuffer: original }
  const renderer = { backend: { isWebGPUBackend: true, device: { queue } } } as unknown as WebGPURenderer
  const probe = measure(renderer, trace)
  probe.draw(100, 1, () => queue.writeBuffer({}, 4, new Float32Array(24), 1, 9))
  probe.draw(116, 2, () => {})
  assert.equal(trace.frames[0].bufferBytes, 36)
  assert.equal(trace.frames[1].bufferBytes, 0)
  assert.equal(trace.frames[1].intervalMs, 16)
  assert.equal(trace.query, 'unsupported')
  assert.equal(trace.frames[0].gpuMs, undefined)
  probe.dispose()
  assert.equal(trace.released, true)
  assert.equal(queue.writeBuffer, original)
})
