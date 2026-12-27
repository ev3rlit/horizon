/** No browser or device queries. Exercise the full stream lifetime, including delayed
 * release, and decode the packed operands independently of the scene shaders. */
import assert from 'node:assert/strict'
import test from 'node:test'
import { createRecordingDevice, type DeviceBuffer } from '@everlight/rendering/device'
import { deformationUsage } from '@everlight/rendering/host'
import { Buffers, type GpuBuffer } from '../../../../packages/rendering/src/device/webgl2/buffers'
import { cells } from './grid-audit'
import { camera, corners } from './grid-input'
import { gridScene } from './grid-scene'
import { deformationBytes } from './grid-upload'

// Count the real WebGL buffer writer's calls into a stub context. In particular,
// a partial final texel in scene.indices takes a PBO patch, not another host texel.
function glWrites() {
  let bytes = 0
  const noop = () => {}
  const create = () => ({})
  const gl = {
    createTexture: create,
    createFramebuffer: create,
    createBuffer: create,
    deleteBuffer: noop,
    deleteFramebuffer: noop,
    deleteTexture: noop,
    bindBuffer: noop,
    framebufferTexture2D: noop,
    texStorage2D: noop,
    readPixels: noop,
    bufferData(_bind: number, size: number) {
      assert.equal(typeof size, 'number')
    },
    bufferSubData(_bind: number, _offset: number, data: Uint8Array) {
      bytes += data.byteLength
    },
    texSubImage2D(
      _target: number,
      _level: number,
      _x: number,
      _y: number,
      width: number,
      height: number,
      _format: number,
      _type: number,
      data: unknown,
    ) {
      if (typeof data !== 'number') bytes += width * height * 16
    },
  }
  const state = {
    texture: noop,
    vertexArray: noop,
    framebuffer: noop,
    forgetTexture: noop,
    forgetFramebuffer: noop,
  }
  const buffers = new Buffers(
    {},
    gl as unknown as WebGL2RenderingContext,
    state as unknown as ConstructorParameters<typeof Buffers>[2],
  )
  const copies = new Map<DeviceBuffer, GpuBuffer>()
  return {
    write(b: DeviceBuffer, offset: number, data: ArrayBufferView) {
      let copy = copies.get(b)
      if (!copy) copies.set(b, (copy = buffers.create(b.description)))
      buffers.write(copy, offset, data)
    },
    count() {
      const current = bytes
      bytes = 0
      return current
    },
    close() {
      buffers.dispose()
      assert.equal(buffers.count, 0)
    },
  }
}

function checkCorners(
  tick: number,
  joints: number,
  eye: number,
  indices: Uint32Array,
  header: Float32Array,
  operands: Float32Array,
) {
  const [cx, cy, cz] = camera(eye).position
  const at = (t: number) =>
    Array.from({ length: 64 }, (_, i) => {
      const u = (i * (joints - 1)) / 63,
        k = Math.floor(u)
      const z = (joint: number) => Math.sin(2 * Math.PI * (t / 60 + joint / joints)) * 0.05
      return z(k) + (u - k) * (z(Math.ceil(u)) - z(k))
    })
  const current = at(tick),
    previous = at(Math.max(0, tick - 1))
  assert.equal(indices.length, corners.length)
  const visited = new Int32Array(4096).fill(-1)
  for (let n = 0; n < corners.length; n++) {
    const point = corners[n],
      vertex = indices[n]
    if (visited[vertex] === point) continue
    if (visited[vertex] !== -1) throw Error('wrong corner mapping')
    visited[vertex] = point
    const i = point % 64,
      h = vertex * 4,
      tag = header[h + 3],
      offset = (Math.abs(tag) - 2) * 4
    let z = 0
    for (let slot = 0; slot < 4; slot++) {
      const w = operands[offset + 8 + slot]
      if (w) z += w * operands[4 * operands[offset + 4 + slot] + 11]
    }
    const x = i / 63,
      y = (point >>> 6) / 63
    if (!(
      Math.sign(tag) === (tick ? 1 : -1) &&
      Math.abs(operands[offset] - x) < 1e-6 &&
      Math.abs(operands[offset + 1] - y) < 1e-6 &&
      Math.abs(z - current[i]) < 1e-6 &&
      Math.abs(header[h] - (x - cx)) < 1e-6 &&
      Math.abs(header[h + 1] - (y - cy)) < 1e-6 &&
      Math.abs(header[h + 2] - (previous[i] - cz)) < 1e-6
    ))
      throw Error('incorrect operands or retained positions ' + [tick, eye, n])
  }
  assert(!visited.includes(-1))
}

for (const compute of [true, false])
  for (const { joints, views } of cells)
    test('04 | offline packed replay ' + [compute ? 'WGSL' : 'GLSL', joints, views], async () => {
      const d = createRecordingDevice({ compute })
      const gl = compute ? undefined : glWrites()
      let indices!: Uint32Array
      const headers: Float32Array[] = [],
        operands: Float32Array[] = []
      const write = d.writeBuffer
      d.writeBuffer = (b, offset, data) => {
        write.call(d, b, offset, data)
        const name = b.description.label
        if (!deformationBytes({ [name]: 1 })) return
        gl?.write(b, offset, data)
        assert.equal(offset, 0)
        const copy = () => new Uint8Array(data.buffer, data.byteOffset, data.byteLength).slice().buffer
        if (name === 'scene.indices') indices = new Uint32Array(copy())
        if (name === 'scene.deformations') headers.push(new Float32Array(copy()))
        if (name === 'scene.vertexOperands') operands.push(new Float32Array(copy()))
      }
      const scene = gridScene(d, { joints, views, path: 'indexed' }, 54)
      try {
        await scene.open()
        const idle = d.idle
        let requests = 0
        d.idle = () =>
          ++requests % 2 ? new Promise<void>((resolve) => setImmediate(resolve)) : idle.call(d)
        let total = 0
        for (let tick = 0; tick <= 240; tick++) {
          d.clear()
          headers.length = operands.length = 0
          const f = await scene.step(tick)
          assert.equal(requests, 2 * (tick + 1))
          assert.equal(f.retained.groups, 0)
          assert.equal(f.retained.samples, 1)
          assert.equal(f.retained.historyBytes, 571536 * views)
          assert.equal(f.accepted.length, views)
          assert.equal(headers.length, views)
          assert.equal(operands.length, views)
          assert(f.contact <= 1e-3)
          for (let i = 0; i < views; i++) checkCorners(tick, joints, i, indices, headers[i], operands[i])
          const bytes = gl?.count() ?? f.upload.bytes
          if (tick) {
            const surface = 4096 * 32 + corners.length * 4
            const perView = 16 * (4096 + 3 * joints + 3 * 4096)
            assert.equal(bytes, surface * (compute ? 1 : 2) + 240 + views * perView)
            total += bytes
          }
        }
        console.log('CPU-only planned host writes (B)', d.language, joints, views, total)
      } finally {
        scene.close()
        gl?.close()
      }
      assert.deepEqual(d.live, [])
      assert(Object.values(deformationUsage(d)).every((n) => n === 0))
    })
