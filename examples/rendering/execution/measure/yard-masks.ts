// Diagnostic replay only. Keep the same camera, instances, LOD, cutouts and depth test.
// In physical/ground the other wetness sources peak at 0.62 and 0.42. Only the stream
// bed can supply >= 0.7. Sample the field before the material's relief and porosity.
import type { Device } from '@everlight/rendering/device'
import type { Day } from './day'

export function tagSurface(source: string, language: Device['language'], ground: boolean) {
  const wg = language === 'wgsl'
  const call = 'surface_pack_normal(surface)'
  if (source.split(call).length !== 2) throw Error('Missing or ambiguous yard normal packing')
  if (ground) {
    const body = /(?:fn|Matter)\s+matter_wet\s*\([^{};]*\bamount\b[^{};]*\)[^{};]*\{/g
    if (source.match(body)?.length !== 1 || !source.includes('0.065, 0.85, 300u'))
      throw Error('Unexpected yard ground wetness input')
    const flag = wg ? 'var<private> yardBed: bool;' : 'bool yardBed = false;'
    source = source.replace(body, (s) => flag + '\n' + s + ' yardBed = amount >= 0.7;')
  }
  const tag = ground ? (wg ? 'select(0.0, -1.0, yardBed)' : '(yardBed ? -1.0 : 0.0)') : '-2.0'
  return source.replace(call, (wg ? 'vec4f' : 'vec4') + '(' + call + '.xyz, ' + tag + ')')
}

export function traceMasks(device: Device) {
  const build = device.createPipeline
  const seen = new Set<string>()
  device.createPipeline = (desc) => {
    const p = desc.program
    const ground = p.label === 'geometry.draw/ground'
    if (!ground && p.label !== 'geometry.draw/stone') return build.call(device, desc)
    const wg = device.language === 'wgsl'
    const body = wg ? p.wgsl?.source : p.glsl?.fragment
    if (!body) throw Error('Missing yard fragment program')
    const source = { ...body, code: tagSurface(body.code, device.language, ground) }
    seen.add(p.label)
    const program = {
      ...p,
      key: p.key + '/diagnostic/yard-mask',
      ...(wg ? { wgsl: { ...p.wgsl!, source } } : { glsl: { ...p.glsl!, fragment: source } }),
    }
    return build.call(device, { ...desc, program })
  }
  return () => {
    device.createPipeline = build
    if (seen.size !== 2) throw Error('Both yard surface programs are required')
  }
}

// A positive sample is visible stream bed, negative is visible stone. Zero is neither.
// The magnitude retains the exact depth buffer sample, with no 8-bit conversion.
export function maskDepth(depth: Float32Array, normal: Float32Array) {
  if (normal.length !== 4 * depth.length) throw Error('Different mask extents')
  const out = new Float32Array(depth.length)
  let rock = 0,
    shore = 0
  for (let i = 0; i < depth.length; i++) {
    const tag = normal[4 * i + 3]
    if (tag >= 0) continue
    if (!(depth[i] > 0 && depth[i] <= 1)) throw Error('Invalid yard depth')
    if (tag === -1) {
      out[i] = depth[i]
      shore++
    } else if (tag === -2) {
      out[i] = -depth[i]
      rock++
    } else throw Error('Unknown yard tag')
  }
  return { out, rock, shore }
}

export async function readMasks(trace: Day) {
  const { data } = await trace.next(false)
  const layer = async (id: string, components: number) => {
    const { width, height, channels, bytes } = await trace.layer(id)
    if (width !== data.outputSize[0] || height !== data.outputSize[1] || channels !== components)
      throw Error('Invalid diagnostic dimensions: ' + id)
    return new Float32Array(Uint8Array.fromBase64(bytes).buffer)
  }
  const depth = await layer('scene.depth', 1)
  const { out, rock, shore } = maskDepth(depth, await layer('gbuffer.normal', 4))
  return { data, rock, shore, bytes: new Uint8Array(out.buffer).toBase64() }
}
