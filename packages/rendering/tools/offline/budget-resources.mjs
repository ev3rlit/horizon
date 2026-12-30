// Instrument the browser API in a disposable page. Measure requested storage,
// never driver-private allocations. Track native buffers even when the renderer
// has no DeviceBuffer for them (uniform, copy, query and readback buffers).
import { formatInfo } from '../../src/device/shared/formats.ts'
import { glFormats } from '../../src/device/webgl2/formats.ts'

export function textureBytes(bytes, width, height, depth, levels, samples, volume) {
  let size = 0
  for (let i = 0; i < levels; i++) {
    size += width * height * depth * samples * bytes
    width = Math.max(1, width >> 1)
    height = Math.max(1, height >> 1)
    if (volume) depth = Math.max(1, depth >> 1)
  }
  if (!Number.isSafeInteger(size) || size <= 0) throw Error('Unaccounted texture')
  return size
}

export function ledger() {
  const active = new Map()
  const totals = { texture: 0, buffer: 0, query: 0, surface: 0 }
  let bytes = 0,
    peak = 0,
    events = 0,
    frame = -1,
    presents = 0
  const changes = []
  const record = (kind, delta) => {
    bytes += delta
    totals[kind] += delta
    events++
    if (delta) changes.push([frame, kind, delta])
    peak = Math.max(peak, bytes)
  }
  const free = (key) => {
    const current = active.get(key)
    if (current) {
      record(current.kind, -current.size)
      active.delete(key)
    }
  }
  function store(key, kind, size) {
    if (!key || !(kind in totals) || !Number.isSafeInteger(size) || size < 0)
      throw Error('Unaccounted GPU allocation ' + kind)
    const old = active.get(key)
    if (old?.size === size && old.kind === kind) return
    free(key)
    active.set(key, { kind, size })
    record(kind, size)
  }
  return {
    step(n) {
      frame = n
    },
    present(target, size) {
      presents++
      store(target, 'surface', size)
    },
    free,
    store,
    snapshot: () => ({ ...totals, bytes, objects: active.size, events, peak, presents }),
    changes,
  }
}

export function track(api, canvas) {
  const book = ledger()
  function after(proto, key, observe) {
    const original = proto[key]
    if (typeof original !== 'function') throw Error('Missing browser method ' + key)
    proto[key] = function (...args) {
      const result = original.apply(this, args)
      observe(this, result, ...args)
      return result
    }
  }
  if (api === 'webgpu') {
    const gpu = GPUDevice.prototype
    after(gpu, 'createBuffer', (_, b) => book.store(b, 'buffer', b.size))
    after(gpu, 'createTexture', (_, t) =>
      book.store(
        t,
        'texture',
        textureBytes(
          formatInfo[t.format]?.bytes,
          t.width,
          t.height,
          t.depthOrArrayLayers,
          t.mipLevelCount,
          t.sampleCount,
          t.dimension === '3d',
        ),
      ),
    )
    after(gpu, 'createQuerySet', (_, q, d) => book.store(q, 'query', d.count * 8))
    for (const type of [GPUBuffer, GPUTexture, GPUQuerySet])
      after(type.prototype, 'destroy', (key) => book.free(key))
    after(GPUCanvasContext.prototype, 'getCurrentTexture', (_, t) => {
      if (!['rgba8unorm', 'bgra8unorm'].includes(t.format)) throw Error('Unknown drawable format')
      book.present(canvas, t.width * t.height * 4)
    })
    after(GPUCanvasContext.prototype, 'unconfigure', () => book.free(canvas))
  } else {
    const gl = WebGL2RenderingContext.prototype
    const formats = new Map(
      Object.entries(glFormats).map(([id, [key]]) => [gl[key], formatInfo[id].bytes]),
    )
    const buffers = new Map(),
      textures = new Map()
    let unit = gl.TEXTURE0,
      draw = null
    after(gl, 'bindBuffer', (_, unused, target, resource) => buffers.set(target, resource))
    after(gl, 'bufferData', (_, unused, target, src, usage, offset = 0, length = 0) => {
      const stride = src?.BYTES_PER_ELEMENT ?? 1
      const bytes =
        typeof src === 'number' ? src : length ? length * stride : src.byteLength - offset * stride
      book.store(buffers.get(target), 'buffer', bytes)
    })
    after(gl, 'activeTexture', (_, unused, key) => {
      unit = key
    })
    after(gl, 'bindTexture', (_, unused, target, key) => textures.set(unit + ':' + target, key))
    for (const op of ['texStorage2D', 'texStorage3D'])
      after(gl, op, (_, unused, target, levels, internal, w, h, d = 1) =>
        book.store(
          textures.get(unit + ':' + target),
          'texture',
          textureBytes(
            formats.get(internal),
            w,
            h,
            target === gl.TEXTURE_CUBE_MAP ? 6 : d,
            levels,
            1,
            target === gl.TEXTURE_3D,
          ),
        ),
      )
    for (const op of [
      'texImage2D',
      'texImage3D',
      'renderbufferStorage',
      'renderbufferStorageMultisample',
      'compressedTexImage2D',
      'compressedTexImage3D',
    ])
      after(gl, op, () => {
        throw Error('Unexpected storage path ' + op)
      })
    after(gl, 'createQuery', (_, q) => book.store(q, 'query', 8))
    for (const op of ['deleteTexture', 'deleteBuffer', 'deleteQuery'])
      after(gl, op, (_, unused, key) => book.free(key))
    after(gl, 'bindFramebuffer', (_, unused, target, key) => {
      if (target !== gl.READ_FRAMEBUFFER) draw = key
    })
    after(gl, 'blitFramebuffer', (ctx) => {
      if (!draw) book.present(canvas, ctx.drawingBufferWidth * ctx.drawingBufferHeight * 4)
    })
  }
  return book
}
