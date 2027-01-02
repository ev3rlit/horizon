import type { MaterialDefinition } from '@everlight/rendering/material'
import { arg, blend, call, math, number, ref, scale, seedPort } from './art-patterns'
import type { Courses, FinishRegion, Microstructure } from './types'

const ratio = (value?: number) => number('ratio', 0, 1, value)
const distance = (value?: number) => number('m', 0.00001, 100000, value)

// One ordinary field definition, shared by the two independent calls. The host
// exposes its value, mask and derivative through existing graph operations.
export const detailBand: MaterialDefinition = {
  use: 'field.detailBand@1',
  inputs: {
    at: { kind: 'point', unit: 'm' },
    zone: { kind: 'field', unit: 'ratio' },
    seed: seedPort,
    offset: number('seed', 0, 1000),
    sizeM: distance(),
    gain: ratio(),
  },
  body: {
    version: 1,
    compose: [
      call('noise', 'grains', {
        at: arg('at'),
        seed: arg('seed'),
        seedOffset: arg('offset'),
        sizeM: arg('sizeM'),
        basis: 'gradient',
        octaves: 4,
        gain: arg('gain'),
        lacunarity: 2.07,
      }),
      // Keep pores inside the piece as well as in the joint. A continuous
      // envelope avoids a step in height at the edge of a patch.
      scale('intensity', arg('zone'), 0.82, 1.06),
      math('signal', 'multiply', ref('intensity'), ref('grains')),
      call('remap', 'bounded', { from: ref('signal'), source: [-1, 1], target: [0, 1] }),
    ],
  },
  outputs: { value: ref('bounded') },
}

type Call = ReturnType<typeof call>
type Link = ReturnType<typeof ref>
/** A measured light or dark joint. Recolouring the seam leaves the intrinsic
 * finish intact. Signed relief is differentiated from the same coverage field. */
export function layCourses(profile: Courses, from: Link, face: Link, compose: Call[]) {
  compose.push(
    scale('mortarRetention', face, 1 - profile.ink, 1),
    call('pigment', 'mortarColor', { mask: face, dark: profile.seam, light: profile.seam }),
    call('tint', 'coursed', { from, gain: ref('mortarRetention'), toward: ref('mortarColor') }),
  )
  if (!profile.reliefM) return ref('coursed')
  if (profile.reliefM < 0) compose.push(math('ridge', 'subtract', 1, face))
  compose.push(
    call('displace', 'laid', {
      from: ref('coursed'),
      amount: profile.reliefM < 0 ? ref('ridge') : face,
      amplitudeM: Math.abs(profile.reliefM) / 2,
      gain: profile.reliefShare,
      datumM: -profile.reliefM / 2,
    }),
  )
  return ref('laid')
}

/** A measured response of pre-existing pieces, substrate, or recessed channels.
 * This layer never reads a microstructure control from the other channel. */
export function finishRegions(
  region: FinishRegion,
  from: Link,
  courses: Courses | undefined,
  bonded: boolean,
  compose: Call[],
) {
  const laid = region.source === 'course'
  const slot = bonded ? 'layout' : 'courses'
  const cut = region.source === 'channel'
  if (laid && !courses) throw new Error('Measured courses are required for this region')
  const mask = laid ? ref(slot, 'fill') : cut ? ref('ornament', 'fill') : ref('body')
  const ink = region.pigment
  let result = from
  if (ink) {
    const run = ink.run
    let paint: Link
    if (run && courses) {
      const length = run.period * courses.heightM
      // stripes is centred on its origin. Align the edge to a complete course
      // for both even and odd widths. No source-map phase is needed.
      compose.push(
        call('transform', 'markFrame', {
          at: ref(bonded ? 'frame' : 'courseFrame'),
          angle: 0,
          scale: [1, 1],
          offsetM: [0, (-run.width * courses.heightM) / 2],
        }),
        call('stripes', 'mark', {
          at: ref('markFrame'),
          angle: Math.PI / 2,
          sizeM: length,
          share: run.width / run.period,
          seed: arg('seed'),
        }),
        call('pigment', 'runColor', {
          dark: ink.colors[0],
          light: ink.colors[2],
          mask: ref('mark', 'mask'),
        }),
      )
      paint = ref('runColor')
    } else {
      // A joint's profile contains both its interior coverage and its cell
      // variation. The same coverage is used below to restore the mortar.
      compose.push(
        call('remap', 'faceVariation', {
          from: laid ? ref(slot, 'profile') : mask,
          source: laid ? [0.57, 1] : cut ? [0, 1] : [0.19, 0.81],
          target: [0, 1],
        }),
        call('gradient', 'facePigment', {
          from: ref('faceVariation'),
          stops: ink.colors.map((v, i) => [i / 2, v]),
        }),
      )
      paint = ref('facePigment')
    }
    if (laid && courses) {
      compose.push(call('mixColor', 'variedPieces', { dark: ref('mortarColor'), light: paint, mask }))
      paint = ref('variedPieces')
    }
    if (cut) compose.push(scale('cutRetention', mask, 1, 1 - ink.share))
    compose.push(
      call('tint', 'faceFinish', {
        from,
        toward: paint,
        gain: cut ? ref('cutRetention') : 1 - ink.share,
      }),
    )
    result = ref('faceFinish')
  }
  if (!region.depthM) return result
  const depth = region.depthM
  if (depth < 0) compose.push(math('negativeStep', 'subtract', 1, mask))
  compose.push(
    call('displace', 'stepHeight', {
      from: result,
      amount: depth < 0 ? ref('negativeStep') : mask,
      amplitudeM: Math.abs(depth) / 2,
      // Keep the face of the piece or the area outside a groove fixed.
      datumM: depth * (laid ? -0.5 : cut ? 0.5 : 0),
    }),
  )
  return ref('stepHeight')
}

/** Keep the two optical and geometric responses in the same physical frame.
 * Only the height contributions are differentiated. The broader foundation
 * can use either an existing wave or the same definition at a second scale. */
export function addDetail(
  spec: Microstructure,
  {
    from,
    at,
    longWave,
    broadZone,
    zones,
  }: {
    from: Link
    at: Link
    longWave: Link
    broadZone: Link
    zones: readonly Link[]
  },
  compose: Call[],
  inputs: Record<string, MaterialDefinition['inputs'][string]>,
) {
  if (!zones.length || zones.length > 2) throw Error('Expected one or two surface regions')
  const zone = zones.length === 2 ? ref('regions') : zones[0]
  if (zones.length === 2) compose.push(blend('regions', zones[0], zones[1], 0.34))
  inputs.lumaDetail = ratio(spec.lumaDetail)
  inputs.lumaSizeM = distance(spec.lumaSizeM)
  inputs.normalDepthM = number(
    'm',
    0,
    Math.min(1000, Math.max(0.00001, spec.normalDepthM * 4, spec.normalSizeM * 0.25)),
    spec.normalDepthM,
  )
  inputs.normalSizeM = distance(spec.normalSizeM)
  const band = (as: string, offset: number, sizeM: string | number, gain: number, region = zone) => ({
    use: detailBand.use,
    options: {
      as,
      at,
      zone: region,
      seed: arg('seed'),
      offset,
      sizeM: typeof sizeM === 'string' ? arg(sizeM) : sizeM,
      gain,
    },
  })
  const broad = spec.foundation
  const restoreM = broad?.amplitudeM ?? spec.restoreM
  compose.push(
    band('pigmentGrain', 593, 'lumaSizeM', spec.lumaGain),
    call('gradient', 'grainsColor', {
      from: ref('pigmentGrain'),
      stops: spec.pigment.map((color, i) => [i / 2, color]),
    }),
    // As an octave falls below the footprint the filtered signal tends to
    // its midpoint. Fade the contribution there, preserving the substrate.
    ...(spec.fade
      ? [
          math('amountAbove', 'subtract', ref('pigmentGrain'), 0.5),
          math('amountBelow', 'subtract', 0.5, ref('pigmentGrain')),
          math('deviation', 'maximum', ref('amountAbove'), ref('amountBelow')),
          call('remap', 'presence', {
            from: ref('deviation'),
            source: [0, spec.fade * 0.5],
            target: [0, 1],
          }),
          math('pigmentStrength', 'multiply', ref('presence'), arg('lumaDetail')),
        ]
      : []),
    math('retain', 'subtract', 1, spec.fade ? ref('pigmentStrength') : arg('lumaDetail')),
    call('tint', 'granulated', { from, gain: ref('retain'), toward: ref('grainsColor') }),
    // Sharp zone masks can introduce a derivative spike much steeper than
    // the fitted gradient. Modulate the pores with the existing cloud instead
    // when the height profile is meant to be continuous across the seam.
    band('reliefGrain', 691, 'normalSizeM', spec.normalGain, spec.smoothZone ? broadZone : zone),
    ...(broad ? [band('shoulder', 787, broad.sizeM, broad.gain, broadZone)] : []),
    ...(restoreM
      ? [
          call('displace', 'foundation', {
            from: ref('granulated'),
            amount: broad ? ref('shoulder') : longWave,
            amplitudeM: restoreM,
            gain: spec.reliefGain,
            datumM: spec.datumM,
          }),
        ]
      : []),
    call('displace', 'pores', {
      from: ref(restoreM ? 'foundation' : 'granulated'),
      amount: ref('reliefGrain'),
      amplitudeM: arg('normalDepthM'),
      gain: restoreM ? 1 : spec.reliefGain,
      datumM: restoreM ? 0 : spec.datumM,
    }),
  )
  return ref('pores')
}
