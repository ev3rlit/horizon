// Forward all commands to the real device. Keep allocations live until release.
// These counters describe engine resources, excluding browser/driver-private allocation.
export function probeDevice(device) {
  const limits = { ...device.capabilities.limits }
  const live = new Map()
  const stats = { presents: 0, writes: 0, readbacks: 0, live: 0, peak: 0, uploaded: 0 }
  function track(handle, size) {
    if (!Number.isSafeInteger(size) || size < 0) throw Error('Invalid resource size')
    live.set(handle, size)
    stats.live += size
    stats.peak = Math.max(stats.live, stats.peak)
    return handle
  }
  function wrote(data) {
    stats.writes++
    stats.uploaded += data.byteLength
  }
  // WebGL 2 binds handles to the creating Backend instance. Preserve that
  // receiver for uninstrumented methods, including pipeline creation.
  const forward = (target, names) =>
    Object.fromEntries(
      names
        .filter((name) => typeof target[name] === 'function')
        .map((name) => [name, { value: target[name].bind(target) }]),
    )
  const measured = Object.create(device, {
    ...forward(device, ['createPipeline', 'resize', 'timing', 'idle', 'measureGroup', 'dispose']),
    capabilities: { value: { ...device.capabilities, limits } },
    createBuffer: {
      value(description) {
        return track(device.createBuffer(description), description.bytes)
      },
    },
    createTexture: {
      value(description) {
        const texture = device.createTexture(description)
        return track(texture, texture.bytes)
      },
    },
    release: {
      value(handle) {
        device.release(handle)
        stats.live -= live.get(handle) ?? 0
        live.delete(handle)
      },
    },
    writeTexture: {
      value(to, region, data) {
        device.writeTexture(to, region, data)
        wrote(data)
      },
    },
    writeBuffer: {
      value(handle, offset, data) {
        device.writeBuffer(handle, offset, data)
        wrote(data)
      },
    },
    begin: {
      value(id) {
        const encoder = device.begin(id)
        return Object.create(encoder, {
          ...forward(encoder, [
            'raster',
            'compute',
            'copyTexture',
            'copyBuffer',
            'submit',
            'submitPending',
          ]),
          present: {
            value(...args) {
              encoder.present(...args)
              stats.presents++
            },
          },
          read: {
            value(...args) {
              stats.readbacks++
              return encoder.read(...args)
            },
          },
        })
      },
    },
  })
  return { device: measured, limits, stats }
}

export async function digest(view) {
  const bytes = await crypto.subtle.digest('SHA-256', view)
  return Array.from(new Uint8Array(bytes), (v) => v.toString(16).padStart(2, '0')).join('')
}

export function inspectOwners(capture, names, count) {
  const { data, channels } = capture
  if (channels !== 4) throw Error('Owner tokens require RGBA8')
  const visible = new Set()
  let pixels = 0
  for (let i = 0; i < data.length; i += channels) {
    const token =
      Math.round(data[i] * 255) +
      256 * Math.round(data[i + 1] * 255) +
      65536 * Math.round(data[i + 2] * 255) +
      16777216 * Math.round(data[i + 3] * 255)
    if (!token) continue
    if (
      token >= names.length ||
      !names[token].startsWith('sample') ||
      !(Number(names[token].slice(6)) < count)
    )
      throw Error('Invalid or evicted sample token ' + token)
    visible.add(token)
    pixels++
  }
  if (!pixels) throw Error('Empty owner attachment')
  if (visible.size !== count) throw Error('Expected ' + count + ' visible IDs, got ' + visible.size)
  return { pixels, distinct: visible.size }
}
