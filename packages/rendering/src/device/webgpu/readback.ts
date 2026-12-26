import { bufferUsage } from './flags'

/** Keeps the buffers the CPU reads from. Reads repeat with the same sizes every few frames,
 * and making a buffer each time would cost more than the copy. */
export function createReadbackPool(device: GPUDevice, keepFrames = 240) {
  const idle: { buffer: GPUBuffer; since: number }[] = []
  let now = 0
  return {
    take(bytes: number): GPUBuffer {
      const size = Math.max(256, 2 ** Math.ceil(Math.log2(bytes)))
      const at = idle.findIndex((entry) => entry.buffer.size === size)
      if (at >= 0) return idle.splice(at, 1)[0].buffer
      return device.createBuffer({
        label: `readback ${size}`,
        size,
        usage: bufferUsage.copyTarget | bufferUsage.mapRead,
      })
    },
    give(buffer: GPUBuffer) {
      idle.push({ buffer, since: now })
    },
    /** Frees buffers nobody asked for lately, e.g. after a single capture. */
    tick() {
      now++
      for (let i = idle.length - 1; i >= 0; i--)
        if (now - idle[i].since > keepFrames) idle.splice(i, 1)[0].buffer.destroy()
    },
    get idle() {
      return idle.length
    },
  }
}
