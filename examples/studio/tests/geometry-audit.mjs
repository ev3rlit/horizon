import { NodeBuilder } from 'three/webgpu'

// Isolated browser run only. Count actual CPU writes and shader builds
// separately from timestamps and playback. Restore both hooks on failure.
export async function auditGeometry(runtime) {
  const frames = Array.from({ length: 36 }, (_, i) => 370 + i)
  await runtime.measure({ mode: 'queue', frames, warmup: 12 })
  const build = NodeBuilder.prototype.build
  const write = GPUQueue.prototype.writeBuffer
  let microBuilds = 0,
    bytes = 0,
    largest = 0
  try {
    NodeBuilder.prototype.build = function (...args) {
      if (this.object?.name?.startsWith('Everlight micropolygon')) microBuilds++
      return build.apply(this, args)
    }
    GPUQueue.prototype.writeBuffer = function (buffer, offset, data, start = 0, size) {
      const count = (size ?? (data.length ?? data.byteLength) - start) * (data.BYTES_PER_ELEMENT ?? 1)
      bytes += count
      largest = Math.max(largest, count)
      return write.apply(this, arguments)
    }
    await runtime.measure({ mode: 'queue', frames, warmup: 0 })
    return { microBuilds, bytes, largest, perFrame: bytes / frames.length }
  } finally {
    NodeBuilder.prototype.build = build
    GPUQueue.prototype.writeBuffer = write
  }
}
