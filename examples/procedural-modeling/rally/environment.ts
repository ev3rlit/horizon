import {
  extent,
  feature,
  lifetime,
  module,
  pass,
  read,
  sampler,
  texture,
  wgsl,
  write,
} from '../../../packages/rendering/src'
import type { HostModule, Light } from '../../../packages/rendering/src/host'
import sources from './lighting/sources.json'
import { fingerprint } from './binding'
export type Location = keyof typeof sources
export type Environment = Awaited<ReturnType<typeof decodeEnvironment>>

/** Decode only a pinned offline conversion. The light source is relative, not a calibrated reference. */
export async function decodeEnvironment(
  name: Location,
  encoded: Uint8Array,
  rotation = sources[name].rotation,
) {
  if ((await fingerprint(encoded)) !== sources[name].gzip) throw Error('Invalid light source ' + name)
  const stream = new Blob([Uint8Array.from(encoded)])
    .stream()
    .pipeThrough(new DecompressionStream('gzip'))
  return radiance(name, new Uint8Array(await new Response(stream).arrayBuffer()), rotation)
}
async function radiance(name: Location, bytes: Uint8Array<ArrayBuffer>, rotation: number) {
  const spec = sources[name]
  if (
    !Number.isFinite(rotation) ||
    spec.width !== 2048 ||
    spec.height !== 1024 ||
    spec.scale <= 0 ||
    spec.encoding !== 'linear-sRGB-D65-RGBA16F-LE'
  )
    throw Error('Invalid light source ' + name)
  if (
    bytes.length !== spec.bytes ||
    bytes.length !== 2048 * 1024 * 8 ||
    (await fingerprint(bytes)) !== spec.raw
  )
    throw Error('Invalid radiance ' + name)
  const pixels = new Uint16Array(bytes.buffer)
  for (let i = 0; i < pixels.length; i += 4)
    if (
      pixels[i] > 0x7bef ||
      pixels[i + 1] > 0x7bef ||
      pixels[i + 2] > 0x7bef ||
      pixels[i + 3] !== 0x3c00
    )
      throw Error('Invalid RGBA16F texel ' + i / 4)
  const [x, y, z] = spec.key.direction,
    delta = rotation - spec.rotation
  const key: Light = {
    id: 'key',
    kind: 'directional',
    direction: [x * Math.cos(delta) + z * Math.sin(delta), y, z * Math.cos(delta) - x * Math.sin(delta)],
    illuminance: spec.key.illuminance,
    angularRadius: spec.key.radius,
    color: [1, 1, 1],
  }
  return { name, rotation, key, pixels, digest: await fingerprint({ spec, rotation }) }
}
export async function environmentResponse(name: Location, r: Response) {
  if (!r.ok) throw Error('Missing ' + name + ' environment')
  const bytes = new Uint8Array(await r.arrayBuffer())
  // Some static servers treat the .gz suffix as HTTP transport encoding.
  // Fetch has already inflated that response. Still require the pinned raw digest.
  const spec = sources[name]
  if (r.headers.get('content-encoding')?.toLowerCase() === 'gzip' && bytes.byteLength === spec.bytes)
    return radiance(name, bytes, spec.rotation)
  return decodeEnvironment(name, bytes)
}
export async function loadEnvironment(name: Location) {
  return environmentResponse(name, await fetch('/lighting/' + name + '.rgba16f.gz'))
}
export function skyInput(env: Environment) {
  const c = Math.cos(env.rotation).toFixed(10),
    s = Math.sin(env.rotation).toFixed(10)
  return feature(
    'rally.sky',
    {
      category: 'sky',
      description: 'Shared linear latitude-longitude capture for the sky and the existing IBL cycle.',
    },
    texture('rally.radiance', {
      description: 'Linear D65, north first',
      format: 'rgba16float',
      size: extent.fixed(2048, 1024),
      lifetime: lifetime.external(),
    }),
    pass.host('rally.upload', {
      operation: 'rally.upload',
      description: 'Supply the selected light asset once per texture generation.',
      writes: [write('rally.radiance', { mode: 'modify' })],
    }),
    module('rally.sky', {
      description: 'Inverse world rotation and pole-safe lookup.',
      fills: 'sky.radiance',
      reads: [read('rally.radiance', { as: 'rally_sky' })],
      samplers: { rally_sample: sampler({ filter: 'linear', address: 'repeat' }) },
      code: wgsl`
 fn sky_radiance(d:vec3f,roughness:f32)->vec3f{
 let x=d.x*(${c})-d.z*(${s});
 let z=d.z*(${c})+d.x*(${s});
 let pole=x*x+z*z<0.0000000001;
 let h=fract(0.5+atan2(x,select(z,1.0,pole))*0.15915494309);
 let v=clamp(acos(clamp(d.y,-1.0,1.0))*0.31830988618,0.00048828125,0.99951171875);
 return textureSampleLevel(rally_sky,rally_sample,vec2f(h,v),0.0).rgb;
 }`,
    }),
  )
}
export function skyHost(env: Environment, onUpload?: () => void): HostModule {
  return {
    id: 'rally.sky',
    operations: {
      'rally.upload': (ctx) => {
        const state = ctx.state('view', () => ({ key: '' }))
        const key = env.digest + '/' + ctx.generation('rally.radiance')
        if (state.key === key) return
        ctx.writeTexture(
          'rally.radiance',
          { x: 0, y: 0, layer: 0, width: 2048, height: 1024 },
          env.pixels,
        )
        state.key = key
        onUpload?.()
      },
    },
  }
}
