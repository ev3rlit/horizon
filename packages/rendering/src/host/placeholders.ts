import type { Bound, Device, DeviceBuffer, DeviceTexture } from '../device/types'
import type { Format } from '../ir/types'
import type { Binding } from '../shader/types'

/** Empty resources for optional reads that nothing supplies. The shader knows through
 * `has_<as>` that it must not use them, but a binding cannot be left out. */
export type Placeholders = Readonly<{
  bind(binding: Extract<Binding, { kind: 'texture' | 'buffer' }>): Bound
  release(): void
}>
/** Creates the placeholders of one device. Each is made when it is first needed. */
export function createPlaceholders(device: Device): Placeholders {
  const textures = new Map<string, DeviceTexture>()
  const buffers = new Map<number, DeviceBuffer>()
  const formats: Record<string, Format> = {
    float: 'rgba8unorm',
    unfilterable: 'r32float',
    uint: 'rgba32uint',
    depth: 'depth32float',
    compare: 'depth32float',
  }
  return {
    bind(binding) {
      if (binding.kind === 'buffer') {
        let buffer = buffers.get(binding.words)
        if (!buffer) {
          const { words } = binding
          buffer = device.createBuffer({
            label: `empty.${words}`,
            bytes: words * 4,
            words,
            usage: ['storage'],
          })
          buffers.set(words, buffer)
        }
        return { kind: 'buffer', buffer }
      }
      const { shape, sample } = binding
      const format = formats[sample]
      const key = `${shape}.${format}`
      let texture = textures.get(key)
      if (!texture) {
        texture = device.createTexture({
          label: `empty.${key}`,
          format,
          shape,
          width: 1,
          height: 1,
          depth: shape === 'cube' ? 6 : 1,
          mips: 1,
          store: false,
          render: format === 'depth32float',
        })
        textures.set(key, texture)
      }
      return { kind: 'texture', texture }
    },
    release() {
      for (const handle of [...textures.values(), ...buffers.values()]) device.release(handle)
      textures.clear()
      buffers.clear()
    },
  }
}
