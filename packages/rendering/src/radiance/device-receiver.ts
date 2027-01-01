/** Direct and reflected irradiance at one GI v1 surface, in a single pinned band. */
import { createRaster, fieldHost, rasterFeature } from '../features/field'
import { u32 } from '../ir/build'
import { same } from '../ir/data'
import { render } from '../render'
import { compileBand, type BandObservation } from './band'
import { bandPass } from './device'
import type { FieldFrame } from './field-program'
import { checkIndirect, indirectReceiver, type IndirectEstimate } from './transport-gi'

type Wall = Extract<BandObservation, { kind: 'wall' }>
type Receiver = Parameters<typeof indirectReceiver>
type Input =
  | null
  | { gi: IndirectEstimate }
  | {
      world: Receiver[1]
      hit: Receiver[2]
      spacing: number
      levels?: number
      bounce: Readonly<Record<string, number>>
    }
const source = 'radiance.receiver.shares'
const output = 'radiance.receiver.result'

/** R/G/B contain total/direct/indirect W/m². A is local GI support.
 * Select one reflected source, or null for direct alone. Surface changes
 * require a new observation. The band pass pins the panel centres. */
export function receiverPass(
  frame: FieldFrame,
  query: Wall,
  input: Input,
  options: { maxBytes?: number } = {},
) {
  const wall = structuredClone(query)
  const { panels } = frame.snapshot().layout
  const columns = panels.length + 1
  const extra = 16 * (4 * columns + 1)
  const limit = options.maxBytes ?? 64 * 1024 * 1024
  if (wall.kind !== 'wall' || !Number.isSafeInteger(limit) || limit <= extra)
    throw RangeError('Invalid receiver or capacity')
  const direct = bandPass(
    frame,
    [
      wall,
      ...panels.map(({ position, direction }) => ({
        kind: 'wall' as const,
        position,
        normal: direction,
      })),
    ],
    { maxBytes: limit - extra },
  )
  function prepare(next: FieldFrame, mode: Input) {
    const { layout, read, emission } = next.snapshot()
    if (!same(layout.panels, panels)) throw RangeError('Receiver panel support changed')
    const band = layout.band
    const data = new Float32Array(4 * columns * 4)
    const validate = (gi: IndirectEstimate) => checkIndirect(read, band, wall.position, wall.normal, gi)
    let proof: IndirectEstimate | undefined
    if (mode !== null && 'gi' in mode) {
      if (Object.keys(mode).length !== 1) throw RangeError('Ambiguous indirect source')
      proof = mode.gi
      validate(proof)
      data.set([0, proof.value, proof.support, 0])
    } else if (mode !== null) {
      const { world, hit, spacing, levels, bounce } = mode
      const ratios = new Map(Object.entries(bounce))
      for (const [id, r] of ratios)
        if (!Object.hasOwn(emission.values, id) || !Number.isFinite(r) || r < 0 || r > 1)
          throw RangeError('Invalid bounce panel')
      const table = indirectReceiver(read, world, hit, spacing, levels)
      const surface = compileBand(layout)
      let row = 0
      // Publish basis vectors over exactly the same occupied cells as capture.
      // GI owns coverage, patch and parent selection. Only the four selected
      // corners can have non-zero weight, even when more levels are resident.
      for (const address of table.addresses) {
        proof = table.publish({
          version: next.version,
          band,
          unit: 'W/m^2',
          path: 'indirect.diffuse',
          cells: Object.fromEntries(
            table.addresses.map(({ key }) => [key, Number(key === address.key)]),
          ),
        })
        validate(proof)
        if (proof.value === 0) continue
        if (row >= 4) throw RangeError('Invalid GI surface support')
        const offset = row++ * columns * 4
        data[offset] = proof.value
        const weights = surface.observe({
          kind: 'wall',
          position: address.position,
          normal: address.normal,
        }).weights
        for (const [i, p] of panels.entries())
          data.set([weights[i], ratios.get(p.id) ?? 0], offset + (i + 1) * 4)
      }
    }
    const peak = Object.values(emission.values).reduce((a, b) => Math.max(a, b), 0)
    if (!Number.isFinite(Math.fround(2 * Math.PI * peak + data[1])))
      throw RangeError('Receiver outside device precision')
    next.guard()
    const raster = createRaster({ columns, rows: 4, origin: [0, 0], spacing: 1 }, data, 4)
    return {
      raster,
      guard() {
        if (proof) validate(proof)
      },
    }
  }
  let current = prepare(frame, input)
  function guard(submitted: FieldFrame) {
    direct.guard(submitted)
    current.guard()
  }
  const rasters = {
    ...direct.rasters,
    [source]: () => {
      guard(frame)
      return current.raster
    },
  }
  const document = render.define(
    'radiance.receiver',
    direct.document,
    rasterFeature(source, {
      size: [columns, 4],
      channels: 4,
      precision: 'full',
      description: 'GI corner shares, projected solid angles and diffuse reflectances.',
    }),
    render.feature(
      'radiance.receiver.light',
      { category: 'lighting', description: 'Compose disjoint direct and reflected irradiance.' },
      render.texture(output, {
        format: 'rgba32float',
        size: render.extent.fixed(1, 1),
        lifetime: render.lifetime.frame(),
      }),
      render.pass.image('radiance.receiver.compose', {
        reads: [render.read(direct.output, { as: 'incoming' }), render.read(source, { as: 'corners' })],
        writes: [render.write(output, { as: 'signal' })],
        effect: true,
        uniforms: { count: u32(panels.length) },
        program: render.wgsl`
          fn kernel(id:vec3u) -> Out {
            let direct=textureLoad(incoming,vec2i(0),0).x;
            let captured=textureLoad(corners,vec2i(0),0);
            var indirect=captured.y;
            var support=captured.z;
            for(var j=0u;j<4u;j++){
              let share=textureLoad(corners,vec2i(0,i32(j)),0).x;
              var energy=0.0;
              for(var i=1u;i<=u.count;i++){
                let response=textureLoad(corners,vec2i(i32(i),i32(j)),0);
                let incident=textureLoad(incoming,vec2i(i32(i),0),0).x;
                let reflected=incident*response.y/3.141592653589793;
                energy+=reflected*response.x;
              }
              indirect+=energy*share;
              support+=share;
            }
            return Out(vec4f(direct+indirect,direct,indirect,min(1.0,support)));
          }
        `,
      }),
    ),
  )
  function update(next: FieldFrame, mode: Input) {
    if (next === frame) throw RangeError('Receiver changes require a new observation')
    const prepared = prepare(next, mode)
    direct.update(next)
    frame = next
    current = prepared
  }
  return Object.freeze({
    document,
    output,
    rasters,
    host: fieldHost({ rasters }),
    bytes: direct.bytes + extra,
    unit: 'W/m^2' as const,
    guard,
    update,
  })
}
