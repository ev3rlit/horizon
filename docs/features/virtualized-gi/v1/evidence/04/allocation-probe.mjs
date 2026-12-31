// Attach only in a separate browser process for storage diagnostics. Observe
// the public create/delete calls without keeping the objects alive. This does
// not expose driver residency, presentation surfaces or the CPU allocator.
export function allocationProbe({ formats, gl, api }) {
  const labels = new WeakMap()
  const errors = []
  const bytes = { texture: 0, buffer: 0 },
    count = { texture: 0, buffer: 0 }
  let revision = 0,
    created = 0,
    returned = 0,
    high = 0,
    action = 'open'
  const peaks = []
  const peak = () => {
    const total = bytes.texture + bytes.buffer
    if (total > high) {
      high = total
      peaks.push({ at: performance.now(), action, total, ...bytes, revision })
    }
  }
  function put(x, kind, size) {
    if (!x || !Number.isSafeInteger(size) || size < 0) throw Error('storage size ' + kind + ' ' + size)
    const prev = labels.get(x)
    if (prev) {
      if (prev.kind !== kind) throw Error('storage type changed')
      if (prev.size === size) return
      bytes[kind] -= prev.size
    } else {
      count[kind]++
      created++
    }
    labels.set(x, { kind, size })
    bytes[kind] += size
    revision++
    peak()
  }
  function drop(x) {
    const prev = labels.get(x)
    if (!prev) return
    labels.delete(x)
    count[prev.kind]--
    bytes[prev.kind] -= prev.size
    revision++
    returned++
  }
  function bind(proto, key, record) {
    const original = proto[key]
    if (!original) throw Error('missing method ' + key)
    proto[key] = function (...args) {
      const result = original.apply(this, args)
      try {
        record(this, result, args)
      } catch (e) {
        if (errors.length < 8) errors.push(key + ' ' + String(e))
      }
      return result
    }
  }
  function texture(x, format, w, h, d, mips, volume, samples) {
    let size = 0
    for (let k = 0; k < mips; k++) {
      size += w * h * d * samples * formats[format]
      w = Math.max(1, w >> 1)
      h = Math.max(1, h >> 1)
      if (volume) d = Math.max(1, d >> 1)
    }
    if (!Number.isSafeInteger(size)) throw Error('unknown format ' + format)
    put(x, 'texture', size)
  }
  if (api === 'webgpu') {
    bind(GPUDevice.prototype, 'createTexture', (_, x) =>
      texture(
        x,
        x.format,
        x.width,
        x.height,
        x.depthOrArrayLayers,
        x.mipLevelCount,
        x.dimension === '3d',
        x.sampleCount,
      ),
    )
    bind(GPUDevice.prototype, 'createBuffer', (_, x) => put(x, 'buffer', x.size))
    bind(GPUTexture.prototype, 'destroy', drop)
    bind(GPUBuffer.prototype, 'destroy', drop)
  } else {
    const proto = WebGL2RenderingContext.prototype
    function store(g, _, [target, mips, internal, w, h, d]) {
      const dim =
        target === g.TEXTURE_2D
          ? '2D'
          : target === g.TEXTURE_3D
            ? '3D'
            : target === g.TEXTURE_CUBE_MAP
              ? 'CUBE_MAP'
              : '2D_ARRAY'
      const obj = g.getParameter(g['TEXTURE_BINDING_' + dim])
      const format = Object.keys(gl).find((f) => g[gl[f]] === internal)
      texture(obj, format, w, h, dim === 'CUBE_MAP' ? 6 : (d ?? 1), mips, dim === '3D', 1)
    }
    bind(proto, 'texStorage2D', store)
    bind(proto, 'texStorage3D', store)
    bind(proto, 'bufferData', (g, _, [target, src, usage, offset, length]) => {
      const key = [
        'ARRAY_BUFFER',
        'ELEMENT_ARRAY_BUFFER',
        'UNIFORM_BUFFER',
        'PIXEL_PACK_BUFFER',
        'PIXEL_UNPACK_BUFFER',
        'COPY_READ_BUFFER',
        'COPY_WRITE_BUFFER',
        'TRANSFORM_FEEDBACK_BUFFER',
      ].find((n) => g[n] === target)
      const obj = g.getParameter(g[key + '_BINDING'])
      const unit = src?.BYTES_PER_ELEMENT ?? 1
      const n =
        typeof src === 'number' ? src : length ? length * unit : src.byteLength - (offset ?? 0) * unit
      put(obj, 'buffer', n)
    })
    bind(proto, 'deleteTexture', (_, r, [x]) => drop(x))
    bind(proto, 'deleteBuffer', (_, r, [x]) => drop(x))
    for (const method of [
      'texImage2D',
      'texImage3D',
      'renderbufferStorage',
      'renderbufferStorageMultisample',
    ])
      bind(proto, method, () => {
        if (errors.length < 8) errors.push('unmeasured ' + method)
      })
  }
  window.giAllocation = {
    mark: (label) => (action = label),
    peaks,
    snapshot: () => {
      const c = document.querySelector('canvas[data-lighting]'),
        s = window.__lightingFrame
      return {
        at: performance.now(),
        action,
        revision,
        created,
        returned,
        count: { ...count },
        bytes: { ...bytes },
        high,
        errors,
        api: c?.dataset.api,
        native: c ? [c.width, c.height] : null,
        frame: c?.dataset.rendered,
        source: c?.dataset.source,
        policy: s?.policy,
        pipeline: s?.pipeline,
        submitted: s?.submitted,
        epoch: s?.epoch,
        selection: s?.virtual?.selection,
        resources: s?.allocatedBytes,
        reservation: s?.virtual?.peakBytes,
        support: s?.support,
      }
    },
  }
}
