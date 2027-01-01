/** A render graph reduction over one pinned radiometric field. */
import { createRaster, editRaster, fieldHost, rasterFeature, type Raster } from '../features/field'
import { render } from '../render'
import { u32 } from '../ir/build'
import { same, freeze } from '../ir/data'
import { compileBand, type BandLayout, type BandObservation } from './band'
import type { FieldFrame } from './field-program'

const output = 'radiance.band.result'
const source = 'radiance.band.source'
const response = 'radiance.band.response'

function raster(columns: number, rows: number, values: Float32Array) {
  if (!values.every(Number.isFinite)) throw RangeError('Band data outside device precision')
  return createRaster({ columns, rows, origin: [0, 0], spacing: 1 }, values, 1)
}

function weights(
  layout: BandLayout,
  queries: readonly BandObservation[],
  columns: number,
  rows: number,
) {
  const geometry = compileBand(layout)
  const matrix = new Float32Array(columns * rows)
  for (const [row, query] of queries.entries())
    matrix.set(geometry.observe(query).weights, row * columns)
  return raster(columns, rows, matrix)
}

/** Keep unchanged emitters resident. A contiguous edit uses one field transfer. */
function amplitudes(frame: FieldFrame, columns: number, prior?: Raster) {
  const { layout, emission } = frame.snapshot()
  const data = new Float32Array(columns * 2)
  for (const [i, p] of layout.panels.entries()) {
    data[i] = emission.values[p.id]
    // An irradiance integral can be pi times larger than the brightest source.
    if (!Number.isFinite(Math.fround(data[i] * Math.PI)))
      throw RangeError('Band integral outside device precision')
  }
  if (!prior) return raster(columns, 2, data)
  let start = 0,
    end = columns
  while (start < end && data[start] === prior.data[start]) start++
  if (start === end) return prior
  while (end > start && data[end - 1] === prior.data[end - 1]) end--
  return editRaster(prior, { x: start, y: 0, width: end - start, height: 1 }, (_, i) => data[i])
}

/** Each output texel is one observation. R is the linear value in the unit at
 * the same index. The CPU prepares geometric weights, never the final sum.
 * Provide the returned host to createRenderer or merge rasters into fieldHost.
 * Call guard on the submitted frame before consuming asynchronous results. */
export function bandPass(
  frame: FieldFrame,
  observations: readonly BandObservation[],
  options: { maxBytes?: number } = {},
) {
  const queries = freeze(structuredClone(observations))
  const count = queries.length
  let { layout } = frame.snapshot()
  const columns = Math.max(2, layout.panels.length),
    rows = Math.max(2, count)
  const bytes = 4 * columns * (rows + 2) + 16 * count
  const limit = options.maxBytes ?? 64 * 1024 * 1024
  if (!count || !Number.isSafeInteger(limit) || limit < bytes || columns > 8192 || rows > 8192)
    throw RangeError('Unsupported band pass dimensions or byte budget')
  let matrix = weights(layout, queries, columns, rows),
    values = amplitudes(frame, columns)
  let current = frame
  const guard = (submitted: FieldFrame) => {
    if (submitted !== current) throw RangeError('Stale band submission')
    submitted.guard()
  }
  const rasters = {
    [source]: () => {
      guard(current)
      return values
    },
    [response]: () => {
      guard(current)
      return matrix
    },
  }
  const units = freeze(
    queries.map((q) => (q.kind === 'wall' ? ('W/m^2' as const) : ('W/(m^2*sr)' as const))),
  )
  const document = render.define(
    'radiance.band',
    rasterFeature(source, {
      size: [columns, 2],
      precision: 'full',
      description: 'Single-band radiance values in source order.',
    }),
    rasterFeature(response, {
      size: [columns, rows],
      precision: 'full',
      description: 'Angular weights and projected solid angles by observation.',
    }),
    render.feature(
      'radiance.band.integral',
      { category: 'lighting', description: 'Integrate pinned band sources over the visible support.' },
      render.texture(output, {
        format: 'rgba32float',
        size: render.extent.fixed(count, 1),
        lifetime: render.lifetime.frame(),
      }),
      render.pass.image('radiance.band.integrate', {
        reads: [render.read(source, { as: 'amplitudes' }), render.read(response, { as: 'weights' })],
        writes: [render.write(output, { as: 'integral' })],
        uniforms: { count: u32(layout.panels.length) },
        effect: true,
        program: render.wgsl`
          fn kernel(id:vec3u) -> Out {
            var sum=0.0;
            for(var i=0u;i<u.count;i++){
              let emitted=textureLoad(amplitudes,vec2i(i32(i),0),0).x;
              let angular=textureLoad(weights,vec2i(i32(i),i32(id.x)),0).x;
              sum+=emitted*angular;
            }
            return Out(vec4f(sum,0.0,0.0,1.0));
          }
        `,
      }),
    ),
  )
  function update(next: FieldFrame) {
    const { layout: added } = next.snapshot()
    const before = current.version,
      after = next.version
    if (
      !same({ ...before, revision: after.revision, at: after.at }, after) ||
      after.revision < before.revision ||
      after.at < before.at ||
      (next !== current && after.revision === before.revision && after.at === before.at) ||
      added.band !== layout.band ||
      next.basis !== current.basis ||
      added.panels.length !== layout.panels.length
    )
      throw RangeError('Incompatible band frame')
    const newMatrix = same(layout, added) ? matrix : weights(added, queries, columns, rows)
    const newValues = amplitudes(next, columns, values)
    next.guard()
    matrix = newMatrix
    values = newValues
    layout = added
    current = next
  }
  return Object.freeze({
    document,
    host: fieldHost({ rasters }),
    rasters,
    guard,
    output,
    units,
    bytes,
    update,
  })
}
