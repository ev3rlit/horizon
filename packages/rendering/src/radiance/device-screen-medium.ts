/** Optical transfer between the receiver and the orthographic observer. */
import type { TiledField } from '../engine'
import { f32 } from '../ir/build'
import { render } from '../render'
import { planeScreenPass, type PlaneScreen } from './device-screen'
import type { FieldFrame } from './field-program'
import { fieldTransmission, opticalMedium, opticalPath, type OpticalMedium } from './transport-medium'

const output = 'radiance.screen.through'
/** Ordered contiguous uniform layers, nearest the observer first. Incident
 * radiance is supplied externally and does not follow the panel power switch.
 * R = transmitted surface sum, G = single scattering, B = transmittance,
 * A = observed total. Surface paths remain accessible through clear. */
export function opticalScreenPass(
  frame: FieldFrame,
  tiles: TiledField,
  screen: PlaneScreen,
  layers: readonly OpticalMedium[],
) {
  const { read, layout } = frame.snapshot()
  const limit = screen.maxBytes ?? 128 * 1024 * 1024
  const extra = screen.width * screen.height * 16
  if (!layers.length || layers.length > 64 || !Number.isSafeInteger(limit) || limit <= extra)
    throw RangeError('Optical screen capacity')
  let from = 0
  const intervals = layers.map((declaration) => {
    const layer = opticalMedium.parse(declaration)
    // A single transfer per screen is valid only for parallel paths through
    // spatially constant media. A volume requires per-ray sampling.
    if (
      frame.dependencies.includes(layer.source) ||
      !read.permittedFields.includes(layer.source) ||
      typeof read.values[layer.source] !== 'number'
    )
      throw RangeError('Expected a separate uniform extinction field')
    const to = from + layer.distance
    const transmission = fieldTransmission(
      read,
      layout.band,
      layer,
      [0, 0, from],
      [0, 0, layer.distance],
    )
    const value = { from, to, transmission, incident: layer.incident, albedo: layer.albedo }
    from = to
    return value
  })
  const { transmission, light } = opticalPath(intervals)
  if (!Number.isFinite(Math.fround(light * 2))) throw RangeError('Scattering outside device range')
  const surface = planeScreenPass(frame, tiles, { ...screen, maxBytes: limit - extra })
  const document = render.define(
    'radiance.opticalScreen',
    surface.document,
    render.feature(
      'radiance.screen.medium',
      {
        category: 'lighting',
        description: 'Transmitted surface and foreground single scattering.',
      },
      render.texture(output, {
        format: 'rgba32float',
        size: render.extent.fixed(screen.width, screen.height),
        lifetime: render.lifetime.frame(),
      }),
      render.pass.image('radiance.screen.transfer', {
        reads: [render.read(surface.output, { as: 'clear_plane' })],
        writes: [render.write(output, { as: 'result' })],
        effect: true,
        uniforms: { transmission: f32(transmission), scatter: f32(light) },
        program: render.wgsl`
     fn kernel(id:vec3u)->Out{
       let visible=textureLoad(clear_plane,vec2i(id.xy),0).w*u.transmission;
       return Out(vec4f(visible,u.scatter,u.transmission,visible+u.scatter));
     }`,
      }),
    ),
  )
  return Object.freeze({
    ...surface,
    clear: surface.output,
    output,
    document,
    bytes: surface.bytes + extra,
  })
}
