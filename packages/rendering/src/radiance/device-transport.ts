/** Single-ray spectral transport, composed with the clear-space band pass. */
import { z } from 'zod'
import { add, normalize, scaleVector } from '../engine'
import { createRaster, fieldHost, rasterFeature } from '../features/field'
import { u32 } from '../ir/build'
import { render } from '../render'
import { bandPass } from './device'
import type { BandObservation } from './band'
import { firstSurface } from './field'
import type { FieldFrame } from './field-program'
import { mirrorDirection } from './optics'
import { fieldTransmission, opticalMedium } from './transport-medium'

const paths = 'radiance.transfer.paths'
const output = 'radiance.transfer.result'
const optics = z.strictObject({
  medium: opticalMedium.optional(),
  transmission: z.record(z.string(), z.number().min(0).max(1)).default({}),
})
type Settings = z.input<typeof optics>

/** R=total, G=direct and B=single scatter in W/(m²·sr). A path cannot
 * represent a mixture of directions, irradiance, or an indirect estimate.
 * Path and emission edits must be submitted together at a new revision. */
export function transportPass(
  frame: FieldFrame,
  observations: readonly BandObservation[],
  settings: Settings,
  options: { maxBytes?: number } = {},
) {
  const queries = structuredClone(observations)
  const width = Math.max(2, frame.snapshot().layout.panels.length + 1)
  const rows = Math.max(2, queries.length)
  const extra = 16 * (width * rows + queries.length)
  const limit = options.maxBytes ?? 64 * 1024 * 1024
  if (width > 8192 || !Number.isSafeInteger(limit) || extra >= limit)
    throw RangeError('Transport capacity')
  const band = bandPass(frame, queries, { maxBytes: limit - extra })
  function prepare(next: FieldFrame, parameters: Settings) {
    const { layout, emission, read } = next.snapshot()
    const { medium, transmission } = optics.parse(parameters)
    for (const id of Object.keys(transmission))
      if (!Object.hasOwn(emission.values, id)) throw RangeError('Unknown optical panel')
    if (layout.panels.length + 1 !== width) throw RangeError('Changed path capacity')
    const data = new Float32Array(width * rows * 4)
    for (const [row, q] of queries.entries()) {
      if (q.kind === 'wall' || (q.kind === 'pixel' && q.samples.length !== 1))
        throw RangeError('Expected a single ray')
      const ray = normalize(
        q.kind === 'mirror' ? mirrorDirection(q.eye, q.position, q.normal) : q.samples[0].direction,
      )
      let start = 0,
        remaining = layout.panels,
        bound = 0
      for (let i = 0; i < width; i++) {
        const { hit, front, dist } = firstSurface(q.position, ray, remaining, layout.blockers)
        const end = medium ? Math.min(dist, medium.distance) : 0
        const through =
          medium && end > start
            ? fieldTransmission(
                read,
                layout.band,
                medium,
                add(q.position, scaleVector(ray, start)),
                scaleVector(ray, end - start),
              )
            : 1
        const glass = hit && Object.hasOwn(transmission, hit.id) ? transmission[hit.id] : 0
        const source = hit && front ? emission.values[hit.id] : 0
        const scatter = medium ? medium.incident * medium.albedo : 0
        bound += source + scatter
        if (!Number.isFinite(Math.fround(bound))) throw RangeError('Path outside device precision')
        // The first surface is already integrated by bandPass. Only deeper
        // surfaces require an additional emission value.
        data.set([through, glass, i === 0 ? 0 : source, scatter], 4 * (row * width + i))
        if (!hit || !glass) break
        start = dist
        remaining = remaining.filter((p) => p !== hit)
      }
    }
    next.guard()
    return createRaster({ columns: width, rows, origin: [0, 0], spacing: 1 }, data, 4)
  }
  let layers = prepare(frame, settings)
  const rasters = {
    ...band.rasters,
    [paths]: () => {
      band.guard(frame)
      return layers
    },
  }
  const document = render.define(
    'radiance.transfer',
    band.document,
    rasterFeature(paths, {
      size: [width, rows],
      channels: 4,
      precision: 'full',
      description: 'Medium transmission, surface transmission, emission, and isotropic source.',
    }),
    render.feature(
      'radiance.transfer.light',
      { category: 'lighting', description: 'Ordered transmission and single scatter.' },
      render.texture(output, {
        format: 'rgba32float',
        size: render.extent.fixed(queries.length, 1),
        lifetime: render.lifetime.frame(),
      }),
      render.pass.image('radiance.transfer.compose', {
        reads: [render.read(band.output, { as: 'first_hit' }), render.read(paths, { as: 'segments' })],
        writes: [render.write(output, { as: 'signal' })],
        effect: true,
        uniforms: { depth: u32(width) },
        program: render.wgsl`
          fn kernel(id:vec3u) -> Out {
            var direct=0.0;
            var scattered=0.0;
            var share=1.0;
            let first=textureLoad(first_hit,vec2i(i32(id.x),0),0).x;
            for(var i=0u;i<u.depth;i++){
              let layer=textureLoad(segments,vec2i(i32(i),i32(id.x)),0);
              scattered+=share*(1.0-layer.x)*layer.w;
              share*=layer.x;
              direct+=share*select(layer.z,first,i==0u);
              share*=layer.y;
            }
            return Out(vec4f(direct+scattered,direct,scattered,1.0));
          }
        `,
      }),
    ),
  )
  function update(next: FieldFrame, parameters: Settings) {
    if (next === frame) throw RangeError('Path edits require a new observation')
    const prepared = prepare(next, parameters)
    band.update(next)
    layers = prepared
    frame = next
  }
  return Object.freeze({
    document,
    output,
    rasters,
    host: fieldHost({ rasters }),
    bytes: band.bytes + extra,
    units: band.units,
    guard: band.guard,
    update,
  })
}
