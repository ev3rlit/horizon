// Diagnostic instrumentation of b2a160d0 only. The baseline used one dense owner buffer.
async function tracePixels(view, points) {
  const {
    renderSize: [width, height],
    frame,
  } = view.inspect()
  const samples = points.map((point) => ({ point, channels: {} }))
  for (const id of [
    'display.color',
    'scene.resolved',
    'scene.color',
    'scene.depth',
    'gbuffer.normal',
    'gbuffer.material',
    'gbuffer.albedo',
    'gbuffer.motion',
  ]) {
    const image = await view.capture(id)
    if (image.width !== width || image.height !== height) throw Error('Invalid capture size')
    for (const sample of samples) {
      const [x, y] = sample.point
      const at = (y * width + x) * image.channels
      sample.channels[id] = Array.from(image.data.subarray(at, at + image.channels))
    }
  }
  const { data } = await view.capture('geometry.virtual.visibility')
  if (!(data instanceof Uint32Array) || data.length < width * height * 2)
    throw Error('Invalid dense buffer')
  const depths = new Float32Array(data.buffer, data.byteOffset, data.length)
  for (const sample of samples) {
    const [x, y] = sample.point
    const at = 2 * (y * width + x)
    const owner = data[at + 1],
      depth = depths[at]
    sample.virtual = owner
      ? {
          kind: 'candidate',
          instanceSlot: owner >>> 16,
          triangle: (owner & 65535) - 1,
          depth,
          matchesDepth: sample.channels['scene.depth'][0] === depth,
        }
      : { kind: 'empty' }
  }
  if (view.inspect().frame !== frame) throw Error('Unexpected frame change')
  return { frame, size: [width, height], samples }
}
