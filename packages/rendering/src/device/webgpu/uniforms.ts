import { alignTo } from '../shared'
import { bufferUsage } from './flags'

export type Slice = Readonly<{ page: UniformPage; offset: number; size: number }>
export type UniformPage = Readonly<{ id: number; buffer: GPUBuffer; bytes: Uint8Array<ArrayBuffer> }>

/** Hands out space for uniform bytes. Queue writes are ordered with submissions, so the
 * same pages can start over after every submission without waiting for the GPU. */
export function createUniformRing(device: GPUDevice, pageBytes = 262144) {
  const alignment = device.limits.minUniformBufferOffsetAlignment
  const pages: UniformPage[] = []
  const used: number[] = []
  let current = 0

  const addPage = (bytes: number) => {
    const page = {
      id: pages.length,
      buffer: device.createBuffer({
        label: `uniforms ${pages.length}`,
        size: bytes,
        usage: bufferUsage.uniform | bufferUsage.copyTarget,
      }),
      bytes: new Uint8Array(bytes),
    }
    pages.push(page)
    used.push(0)
  }

  return {
    allocate(bytes: Uint8Array): Slice {
      // Structs end on a multiple of their alignment, which the caller may have cut off.
      const size = alignTo(bytes.length, 16)
      while (pages[current] && used[current] + size > pages[current].bytes.length) current++
      if (!pages[current]) addPage(Math.max(pageBytes, size))
      const page = pages[current]
      const offset = used[current]
      page.bytes.set(bytes, offset)
      page.bytes.fill(0, offset + bytes.length, offset + size)
      used[current] = alignTo(offset + size, alignment)
      return { page, offset, size }
    },
    /** Sends everything handed out since the last call. Must run right before a submission. */
    upload() {
      pages.forEach((page, i) => {
        if (used[i])
          device.queue.writeBuffer(page.buffer, 0, page.bytes, 0, Math.min(used[i], page.bytes.length))
      })
      this.reset()
    },
    reset() {
      used.fill(0)
      current = 0
    },
  }
}

/** Supplies `draw.index`. The numbers never change, so they are written once and records
 * select theirs with a dynamic offset. `firstInstance` would need an optional feature. */
export function createDrawIndices(device: GPUDevice) {
  const stride = Math.max(16, device.limits.minUniformBufferOffsetAlignment)
  const perChunk = 256
  const chunks: GPUBuffer[] = []
  return {
    size: 16,
    at(index: number): Readonly<{ chunk: number; buffer: GPUBuffer; offset: number }> {
      const chunk = Math.floor(index / perChunk)
      chunks[chunk] ??= (() => {
        const buffer = device.createBuffer({
          label: `draw indices ${chunk}`,
          size: stride * perChunk,
          usage: bufferUsage.uniform,
          mappedAtCreation: true,
        })
        const words = new Uint32Array(buffer.getMappedRange())
        for (let i = 0; i < perChunk; i++) words[(i * stride) / 4] = chunk * perChunk + i
        buffer.unmap()
        return buffer
      })()
      return { chunk, buffer: chunks[chunk], offset: (index % perChunk) * stride }
    },
  }
}
