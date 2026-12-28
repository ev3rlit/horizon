import { f32, feature, input, pass, read, wgsl, write } from '../../../packages/rendering/src/index.js'
import type { Device } from '../../../packages/rendering/src/device/types.js'
import { sceneBuffers } from '../../../packages/rendering/src/scene/layout.js'
import limits from '../../../docs/features/procedural-modeling/verification/v3/design/limits.json' with { type: 'json' }

// Only the edit latency session enables this pass. A revision is read from the
// render world and checked on the final presentation, after glass and tone mapping.
export const editStamp = feature(
  'rally.editor',
  { category: 'output', description: 'Identify the displayed edit revision.' },
  pass.image('rally.editor.mark', {
    reads: [read('display.color', { as: 'imageBefore', stage: 'toneMapping' })],
    writes: [write('display.color', { as: 'color', stage: 'overlay' })],
    uniforms: { revision: f32(input('rally.revision')) },
    program: {
      code: wgsl`
    fn kernel(id: vec3u) -> Out {
      if (id.y < 8u && id.x < 144u) {
        let bits = (u32(u.revision) << 2u) | 2u;
        let value = f32((bits >> (id.x / 8u)) & 1u);
        return Out(vec4f(vec3f(value), 1.0));
      }
      return Out(textureLoad(imageBefore,vec2i(id.xy),0));
    }`,
    },
  }),
)
export function visibleRevision({
  width,
  height,
  data,
}: {
  width: number
  height: number
  data: Uint8Array
}) {
  if (width < 144 || height < 8 || data.length !== width * height * 4) throw Error('Missing stamp')
  let bits = 0
  for (let k = 0; k < 18; k++) {
    const pos = 4 * (4 * width + k * 8 + 4)
    const v = data[pos]
    if (v > 240) bits |= 1 << k
    else if (v > 15) throw Error('Ambiguous stamp')
  }
  if ((bits & 3) !== 2) throw Error('Calibration mismatch')
  return bits >>> 2
}

// Use the sizes of the live engine allocations, including simultaneous old and
// new mesh generations and all surface texture levels. Shared targets include
// the frame, shadows, and the transient allocations for the transparent layers.
const vehicle = new Set([
  ...Object.values(sceneBuffers).map((b) => b.id),
  'scene.colorTextures',
  'scene.dataTextures',
])
export function allocations(device: Device) {
  type Handle = Parameters<Device['release']>[0]
  const live = new Map<Handle, { label: string; bytes: number }>()
  const sizes = { vehicle: 0, shared: 0 }
  const peak = { vehicle: 0, shared: 0 }
  const labels = new Map<string, number>()
  function add(label: string, delta: number) {
    const key = vehicle.has(label) ? 'vehicle' : 'shared'
    sizes[key] += delta
    labels.set(label, (labels.get(label) ?? 0) + delta)
    peak[key] = Math.max(peak[key], sizes[key])
    if (sizes.vehicle > limits.maxVehicleBytes) throw Error('Vehicle allocation limit')
  }
  function track<T extends Handle>(handle: T, label: string, bytes: number) {
    live.set(handle, { label, bytes })
    add(label, bytes)
    return handle
  }
  const wrapped: Device = {
    // Hardware backends own handles by receiver. Their prototype methods are
    // not enumerable and must run against the original device.
    capabilities: device.capabilities,
    language: device.language,
    lost: device.lost,
    begin: device.begin.bind(device),
    resize: device.resize.bind(device),
    timing: device.timing.bind(device),
    idle: device.idle.bind(device),
    writeTexture: device.writeTexture.bind(device),
    writeBuffer: device.writeBuffer.bind(device),
    dispose: device.dispose.bind(device),
    async createPipeline(d) {
      return track(await device.createPipeline(d), 'pipelines', 0)
    },
    createTexture(d) {
      if (
        (d.label === 'scene.colorTextures' || d.label === 'scene.dataTextures') &&
        (d.depth > 8 || d.width > 2048 || d.height > 2048)
      )
        throw Error('Surface texture budget')
      const t = device.createTexture(d)
      return track(t, d.label, t.bytes)
    },
    createBuffer(d) {
      return track(device.createBuffer(d), d.label, d.bytes)
    },
    release(h) {
      const entry = live.get(h)
      device.release(h)
      if (entry) {
        live.delete(h)
        add(entry.label, -entry.bytes)
      }
    },
  }
  return {
    wrapped,
    report: () => ({
      handles: live.size,
      peakVehicleBytes: peak.vehicle,
      sharedBytes: peak.shared,
      live: Object.fromEntries(labels),
    }),
  }
}

export async function onDisplay() {
  if (document.hidden) throw Error('Hidden measurement page')
  return await new Promise<number>((resolve, reject) => {
    const timer = setTimeout(() => reject(Error('Display timeout')), limits.guardMs.frame)
    requestAnimationFrame((t) => {
      clearTimeout(timer)
      resolve(t)
    })
  })
}
export async function screenClock() {
  const timestamps: number[] = []
  for (let i = 0; i <= 30; i++) timestamps.push(await onDisplay())
  const ms = timestamps
    .slice(1)
    .map((t, i) => t - timestamps[i])
    .sort((a, b) => a - b)[14]
  const hz = Math.round(1000 / ms)
  if (devicePixelRatio !== limits.device.scale || hz !== limits.device.hz)
    throw Error('Unexpected display scale or refresh')
  return { timestamps, hz, scale: devicePixelRatio }
}
