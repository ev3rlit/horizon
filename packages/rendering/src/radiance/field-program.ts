/** Bind one directional layout to immutable Virtualized Field samples. */
import { z } from 'zod'
import { EngineFault, observation, virtualField as vf, type Result } from '../engine'
import { freeze } from '../ir/data'
import { version } from '../representation'
import { compileBand, type BandLayout, type BandObservation } from './band'
import { box } from './field'

export type FieldScene = Readonly<{
  layout: BandLayout
  /** A schema identity for the source's directional basis, not a color transform. */
  basis: string
  fields: readonly vf.Ref[]
  /** Stable panel ID to source or derived Field ID. */
  emission: Readonly<Record<string, string>>
  /** Optional additional opaque geometry in the same pinned observation. */
  occlusion?: string
}>
function take<T>(r: Result<T>): T {
  if (!r.ok) throw new EngineFault(r.error)
  return r.value
}
export type RadiometricUnit = 'W/(m^2*sr)' | 'W/m^2'
/** Return the error key for this measured quantity. Photometric keys cannot match it. */
export function bandMetric(unit: RadiometricUnit) {
  if (unit === 'W/m^2') return 'irradiance.maxAbs.W-m2'
  if (unit === 'W/(m^2*sr)') return 'radiance.maxBandAbs.W-m2-sr'
  throw RangeError('Unsupported radiometric unit')
}

/** The field values are constant over individual panels. The orientation and
 * support come from the layout; the amplitudes are sampled at their centres. */
export function compileFieldScene(input: FieldScene, rules?: vf.FieldOptions['rules']) {
  const spec = freeze(structuredClone(input))
  const { basis, fields, emission, occlusion } = spec
  const { band, panels } = spec.layout
  const clear = compileBand(spec.layout)
  if (
    !basis.trim() ||
    basis.trim() !== basis ||
    basis.length > 128 ||
    band !== band.trim() ||
    Object.keys(emission).length !== panels.length
  )
    throw RangeError('Invalid basis or panel support')
  const refs = new Map(fields.map((f) => [f.id, f]))
  const sources = panels.map(({ id }) => {
    const ref = Object.hasOwn(emission, id) && refs.get(emission[id])
    if (!ref) throw RangeError('Missing field for ' + id)
    return ref
  })
  const outputs = Object.fromEntries(
    sources.map((ref, i) => {
      const [x, y, z] = panels[i].position
      return ['p' + i, vf.at(ref, { x, y, z })]
    }),
  )
  const program = take(vf.compile({ fields, outputs }, { rules }))
  const info = program.explain()
  const byId = new Map(info.fields.map((row) => [row.declaration.id, row]))
  for (const source of sources) {
    const { domain, value } = byId.get(source.id)!
    if (
      domain.unit !== 'm' ||
      domain.axes !== 'xyz' ||
      value.unit !== 'W/(m^2*sr)' ||
      value.quantity !== 'radiance' ||
      value.shape !== 'scalar' ||
      value.support !== 'point' ||
      value.band !== band ||
      value.basis !== basis
    )
      throw RangeError('Incompatible source ' + source.id)
  }
  if (occlusion !== undefined && (!occlusion.trim() || refs.has(occlusion)))
    throw RangeError('Ambiguous geometry channel')
  function open(binding: vf.FieldBinding) {
    const pin = binding.observation
    const guards = [pin, ...(binding.parents ?? [])]
    const providers = info.reads.map((id) => binding.providers[id])
    const checks = providers.map((p) => p?.valid)
    let closed = false
    function guard() {
      if (
        closed ||
        guards.some((p) => !observation.valid(p) || p.quality !== 'exact') ||
        checks.some((f) => f?.() === false)
      )
        throw RangeError('Unavailable radiance observation')
    }
    guard()
    // Do not silently certify a numerical estimate as an exact source.
    for (const p of providers) {
      if (
        !p ||
        p.supply?.lost?.length ||
        Object.values(p.supply?.bounds ?? {}).some((b) => b.proof !== 'bound' || b.value !== 0)
      )
        throw RangeError('Incomplete emission source')
    }
    const extra =
      occlusion === undefined
        ? []
        : z.array(box).parse(pin.permittedFields.includes(occlusion) ? pin.values[occlusion] : undefined)
    const layout = extra.length
      ? freeze({ ...spec.layout, blockers: [...(spec.layout.blockers ?? []), ...extra] })
      : spec.layout
    const geometry = extra.length ? compileBand(layout) : clear
    const reader = take(program.open({ ...binding, purpose: 'decision' }))
    const data = (() => {
      try {
        return take(reader.read())
      } finally {
        reader.release()
      }
    })()
    const values = Object.fromEntries(panels.map(({ id }, i) => [id, data.values['p' + i] as number]))
    const emission = freeze({ band, unit: 'W/(m^2*sr)' as const, values })
    const source = geometry.emit(emission)
    const stamp = freeze(version(pin))
    guard()
    function evaluate(query: BandObservation, request?: { unit: RadiometricUnit; max: number }) {
      guard()
      const response = geometry.observe(query)
      if (request && request.unit !== response.unit) throw RangeError('Incompatible error budget')
      const result = source.evaluate(response, request?.max)
      const metric = bandMetric(result.unit)
      const supply = freeze({
        provides: [query.kind === 'wall' ? 'irradiance' : 'radiance'],
        conditions: { band, basis, unit: result.unit, measure: query.kind },
        bounds: { [metric]: { value: result.bound, proof: 'bound' as const } },
      })
      guard()
      return freeze({ ...result, supply, version: stamp })
    }
    /** Decide a threshold on the declared samples, refining an ambiguous
     * grouping with the complete integral on the same pinned observation. */
    function atLeast(
      query: BandObservation,
      request: { unit: RadiometricUnit; max: number; threshold: number },
    ) {
      guard()
      const response = geometry.observe(query)
      if (response.unit !== request.unit) throw RangeError('Incompatible threshold unit')
      const decision = take(
        vf.decide(pin, request.threshold, (_, precision) => {
          guard()
          const { value, bound } = source.evaluate(
            response,
            precision === 'current' ? request.max : undefined,
          )
          return { proof: 'bound', interval: [Math.max(0, value - bound), value + bound] }
        }),
      )
      guard()
      return decision
    }
    return Object.freeze({
      evaluate,
      atLeast,
      guard,
      basis,
      dependencies: Object.freeze([...info.reads, ...(occlusion ? [occlusion] : [])]),
      version: stamp,
      snapshot() {
        guard()
        return { layout, emission, read: pin, evidence: data.evidence }
      },
      release() {
        closed = true
      },
    })
  }
  return Object.freeze({ spec, document: program.document, open })
}
export type FieldFrame = ReturnType<ReturnType<typeof compileFieldScene>['open']>
