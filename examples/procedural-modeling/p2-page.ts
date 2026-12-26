import { device, open, checked } from './verify-device'
import { openP2Reader } from './p2-reader'

let reader: Awaited<ReturnType<typeof openP2Reader>>

// Exercise the exact readback format on this same device before compiling the scene.
export async function probe(api: 'webgl2' | 'webgpu') {
  const adapter = await open(api)
  return checked(async () => {
    const texture = device.createTexture({
      label: 'B03 smoke',
      format: 'rgba32float',
      shape: '2d',
      width: 2,
      height: 2,
      depth: 1,
      mips: 1,
      store: false,
      render: true,
    })
    try {
      const to = { texture, layer: 0, mip: 0 }
      const expected = Float32Array.from({ length: 16 }, (_, i) => i / 8 - 1)
      device.writeTexture(to, { x: 0, y: 0, width: 2, height: 2 }, expected)
      const encoder = device.begin(0)
      const pending = encoder.read(to)
      encoder.submit()
      const { data } = await pending
      if (data.length !== expected.length || expected.some((value, i) => value !== data[i]))
        throw Error('Invalid floating-point readback')
      return adapter
    } finally {
      device.release(texture)
    }
  })
}

Object.assign(globalThis, {
  openP2: probe,
  startP2: (seed: 42 | 43) =>
    checked(async () => {
      reader = await openP2Reader(device, seed)
      return reader.inputs
    }),
  drawP2: (pose: 0 | 1) => checked(() => reader.draw(pose)),
  closeP2: async () => {
    reader.dispose()
    await checked(() => device.idle())
    device.dispose()
  },
})
