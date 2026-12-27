import type { Device } from '@everlight/rendering/device'
import type { WebGPUDevice } from '@everlight/rendering/webgpu'
import type { WebGL2Device } from '@everlight/rendering/webgl2'

export type Counters = { [name: string]: number }
export type Upload = { source: Counters; native: Counters; writes: number; bytes: number }
function add(to: Counters, key: string, n: number) {
  if (!Number.isSafeInteger(n) || n < 0) throw Error('write size ' + [key, n])
  to[key] = (to[key] ?? 0) + n
}
const dataBytes = (data: ArrayBufferView | ArrayBuffer, offset = 0, count?: number) => {
  const bytes = 'BYTES_PER_ELEMENT' in data ? Number(data.BYTES_PER_ELEMENT) : 1
  return count ? count * bytes : data.byteLength - offset * bytes
}
const deformation =
  /^scene\.(vertices|indices|meshes|instances|deformations|vertexOperands|members|batches|draws|casterDraws)$/
export function deformationBytes(native: Counters) {
  return Object.entries(native).reduce((sum, [name, n]) => (deformation.test(name) ? sum + n : sum), 0)
}
/** Count native host writes within each named device write. GPU-local copies and reads do not cross this boundary. */
export function monitor(device: Device, hardware: boolean) {
  const { writeBuffer, writeTexture } = device
  let active: string | undefined
  let totals: Upload = { source: {}, native: {}, bytes: 0, writes: 0 }
  function observe(n: number, name = active ?? 'other') {
    add(totals.native, name, n)
    if (deformation.test(name)) totals.bytes += n
    totals.writes++
  }
  const restore: (() => void)[] = []
  // Patch only this device and restore own/inherited functions exactly on close.
  function wrap(receiver: object, name: string, observeCall: (...args: any[]) => void) {
    const original = Reflect.get(receiver, name)
    const prior = Object.getOwnPropertyDescriptor(receiver, name)
    Object.defineProperty(receiver, name, {
      configurable: true,
      writable: true,
      value: function (this: unknown, ...args: unknown[]) {
        const result = Reflect.apply(original, this, args)
        observeCall(...args)
        return result
      },
    })
    restore.push(() => {
      if (prior) Object.defineProperty(receiver, name, prior)
      else Reflect.deleteProperty(receiver, name)
    })
  }
  if (hardware && device.language === 'wgsl') {
    const queue = (device as WebGPUDevice).gpu.queue
    wrap(queue, 'writeBuffer', (buffer, _o, data, start = 0, length) =>
      observe(dataBytes(data, start, length), buffer.label === active ? active : 'other'),
    )
  } else if (hardware) {
    const gl = (device as WebGL2Device).gpu
    wrap(gl, 'bufferSubData', (_bind, _offset, data, start = 0, length) =>
      observe(dataBytes(data, start, length)),
    )
    wrap(gl, 'bufferData', (_bind, data, _usage, start = 0, length) => {
      if (typeof data !== 'number') observe(dataBytes(data, start, length), 'other')
    })
    wrap(gl, 'texSubImage2D', (_t, _l, _x, _y, width, height, format, type, data) => {
      // Packed storage tables are RGBA32UI. A numeric offset is a GPU-local PBO transfer.
      if (active && format === gl.RGBA_INTEGER && type === gl.UNSIGNED_INT && typeof data !== 'number')
        observe(width * height * 16)
    })
  }
  device.writeBuffer = (b, o, data) => {
    const label = b.description.label
    add(totals.source, label, data.byteLength)
    active = label
    try {
      writeBuffer.call(device, b, o, data)
      if (!hardware) observe(data.byteLength)
    } finally {
      active = undefined
    }
  }
  device.writeTexture = (t, r, d) => {
    add(totals.source, 'texture', d.byteLength)
    writeTexture.call(device, t, r, d)
  }
  return {
    take() {
      const out = totals
      totals = { source: {}, native: {}, writes: 0, bytes: 0 }
      return out
    },
    close() {
      device.writeBuffer = writeBuffer
      device.writeTexture = writeTexture
      for (const reset of restore.reverse()) reset()
    },
  }
}
