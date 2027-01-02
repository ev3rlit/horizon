import type { MaterialDefinition } from '@everlight/rendering/material'
import { dimensionsOf } from './art-dimensions'
import { addDetail, detailBand, finishRegions, layCourses } from './art-detail'
import {
  arg,
  blend,
  call,
  math,
  noise,
  number,
  patterns,
  ref,
  scale,
  seedPort,
  smooth,
} from './art-patterns'
import type { CatalogEntry, Courses } from './types'

type Call = ReturnType<typeof call>
type Dims = ReturnType<typeof dimensionsOf>
type Port = MaterialDefinition['inputs'][string]
type Controls = Record<string, Port>
const ratio = (value: number) => number('ratio', 0, 1, value)
const metres = (value: number) => number('m', 0.00001, 1e4, value)

function motif(role: string, leaf: string) {
  if (role === 'joint') {
    if (leaf === 'Herringbone' || leaf === 'Herringbone Pavers') return patterns.herringbone
    if (leaf === 'Basketweave') return patterns.basket
  }
  if (!Object.hasOwn(patterns, role)) throw new Error('Unsupported motif ' + role)
  return patterns[role as keyof typeof patterns]
}

// Both stages are ordinary library calls. Store every material-specific choice on the call,
// keeping the pinned bodies of the reusable functions identical across all catalog items.
function layer(
  pattern: MaterialDefinition,
  as: string,
  at: ReturnType<typeof ref>,
  dims: Dims,
  contrast: number,
  courses?: Courses,
) {
  const primary = as === 'layout'
  const size = primary ? dims.pitchM : dims.detailM
  const height = size / (primary ? dims.aspect : 1.8)
  const wood = pattern === patterns.growth
  const fineM = Math.max(0.00001, size * (wood ? 0.23 : 0.31))
  const available: Record<string, unknown> = {
    at,
    seed: arg('seed'),
    pitchM: arg(primary ? 'pitchM' : 'detailM'),
    heightM: height,
    gapM: Math.min(height, size) * 0.046,
    bevelM: Math.max(0.00001, Math.min(height, size) * 0.029),
    chipM: Math.max(0.00001, Math.min(height, size) * 0.011),
    shift: primary ? (dims.measured?.stagger ?? (dims.aspect > 1.9 ? 0.5 : 0)) : 0,
    fineM,
    driftM: wood ? size * 8 : size * 1.8,
    bendM: wood ? size * 1.9 : size * 0.25,
    density: 0.39 + contrast * 0.14 + 0.21 * Math.sqrt(1 - (dims.measured?.area ?? 0.25)),
    reach: primary ? -0.035 : 0.09 - contrast * 0.2,
    share: pattern === patterns.vein ? 0.053 : wood ? 0.19 + contrast * 0.18 : 0.42,
    aperture: 0.045 + contrast * 0.08 + (dims.measured?.connectivity ?? 0.5) * 0.072,
    lift: 0.19 + 0.22 * contrast,
    level: 0.4 + contrast * 0.18,
    bed: ref('layout', 'profile'),
    ...(courses && {
      gapM: courses.gapM,
      bevelM: courses.bevelM,
      chipM: courses.chipM,
      shift: courses.shift,
    }),
  }
  const options = Object.fromEntries(Object.keys(pattern.inputs).map((key) => [key, available[key]]))
  return { use: pattern.use, options: { as, ...options } }
}

function join(entry: CatalogEntry, compose: Call[]) {
  const face = ref('layout', 'fill')
  const mask = ref('ornament', 'fill')
  compose.push(math('amount', 'multiply', mask, arg('strength')))
  const amount = ref('amount')
  let active = amount
  let fill = face
  let height = ref('bed')
  switch (entry.join) {
    case 'raise':
    case 'cut':
    case 'inside': {
      if (entry.join === 'inside') {
        compose.push(math('inner', 'multiply', face, amount))
        active = ref('inner')
      }
      compose.push(
        math('offset', 'multiply', active, ref('ornament', 'profile')),
        math('range', 'multiply', ref('offset'), 0.24),
        math('relief', entry.join === 'cut' ? 'subtract' : 'add', height, ref('range')),
      )
      height = ref('relief')
      break
    }
    case 'open': {
      // In the metal lattice, the spaces between the plate interiors carry the bars.
      if (entry.primary === 'joint') {
        compose.push(math('bars', 'subtract', 1, face))
        fill = ref('bars')
      }
      compose.push(math('solid', 'maximum', fill, amount))
      fill = ref('solid')
      break
    }
    case 'inlay':
    case 'polish':
    case 'cover':
      break
    default:
      throw new Error('Unsupported material join ' + entry.join)
  }
  return { active, fill, height }
}

function colorRamp(
  entry: CatalogEntry,
  inputs: Controls,
  compose: Call[],
  from: ReturnType<typeof ref>,
) {
  const ramp = (as: string, palette: NonNullable<CatalogEntry['palette']>) => {
    // Collapse identical measured stops so small changes in the mask remain visible.
    const plateau = [palette[0], palette[2]].some((stop) =>
      stop.every((value, i) => value === palette[1][i]),
    )
    return call('gradient', as, {
      from,
      stops: [[0, palette[0]], ...(plateau ? [] : [[0.5, palette[1]]]), [1, palette[2]]],
    })
  }
  compose.push(ramp('pigment', entry.palette!))
  let color = ref('pigment')
  for (const [key, palette] of Object.entries(entry.colors)) {
    inputs[key] = ratio(0)
    compose.push(
      ramp(key, palette),
      call('number', key + 'Share', { value: arg(key) }),
      call('mixColor', key + 'Mix', { dark: color, light: ref(key), mask: ref(key + 'Share') }),
    )
    color = ref(key + 'Mix')
  }
  return color
}

// The substrate, deposited matter, and later exposure remain separately replaceable.
function exposure(
  entry: CatalogEntry,
  dims: Dims,
  compose: Call[],
  inputs: Controls,
  base: ReturnType<typeof ref>,
) {
  const conditions = entry.condition
  const has = (key: string) => conditions.includes(key)
  const rust = has('rusted') && entry.join !== 'cover',
    moss = has('mossy'),
    paint = has('painted') && entry.join !== 'cover'
  const grime = has('dirty')
  if (!rust && !moss && !paint && !grime) return base
  inputs.deposit = ratio(paint ? 0.91 : 0.79)
  const tone = rust
    ? [0.26, 0.064, 0.021]
    : moss
      ? [0.076, 0.127, 0.032]
      : paint
        ? entry.palette![2]
        : entry.palette![1]
  const depth = Math.min(moss ? 0.009 : 0.0016, dims.depthM * (moss ? 0.61 : 0.17))
  compose.push(
    noise('exposure', ref('frame'), dims.cloudM, 125, 4),
    math('shelter', 'subtract', ref('exposure'), ref('layout', 'profile')),
    smooth('residue', ref('shelter'), paint ? -1.06 : -0.44, paint ? -0.65 : 0.04),
    math('deposit', 'multiply', arg('deposit'), ref('residue')),
    blend('bloom', ref('residue'), ref('cloud'), 0.38),
    call('mixColor', 'residueColor', { dark: entry.palette![0], light: tone, mask: ref('bloom') }),
    call('surface', 'sediment', {
      color: ref('residueColor'),
      // On a polished paint film the lobe belongs to the exposed finish. A fixed
      // lobe here would hide both the measured roughness and the polish control.
      roughness: paint && !rust && entry.join === 'polish' ? ref('roughness') : paint ? 0.49 : 0.89,
      metallic: 0,
      occlusion: 1,
      relief: ref('cloud'),
      depthM: depth,
    }),
    call('coat', 'accretion', {
      base,
      top: ref('sediment'),
      share: ref('deposit'),
      follow: 0.95,
      riseM: depth,
    }),
  )
  return ref('accretion')
}

/** Second spectral band. The analysis host measures the same calls independently,
 * without accessing a renderer or retaining a spatial field in the saved graph. */
export function heightBand(entry: CatalogEntry, seed: unknown, direction: unknown): Call[] {
  const profile = entry.measure!
  return [
    call('transform', 'bandFrame', { angle: direction, scale: [1, 1], offsetM: [0, 0] }),
    call('transform', 'elongated', {
      at: ref('bandFrame'),
      angle: 0,
      scale: [1, Math.max(0.14, 1 - profile.axis * 0.96)],
      offsetM: [0, 0],
    }),
    call('noise', 'bandSignal', {
      at: ref('elongated'),
      seed,
      sizeM: profile.wavelenM,
      seedOffset: 471,
      octaves: 3,
      gain: 0.35,
      lacunarity: 2.17,
      basis: 'gradient',
    }),
    call('remap', 'frequency', { from: ref('bandSignal'), source: [-1, 1], target: [0, 1] }),
  ]
}

/** Select and close the authoring definitions for one source. No image, external resource,
 * callback, or other entry is needed to inline or run the resulting graph.
 * pitchM, detailM and depthM are art controls in metres. direction rotates the sampling
 * frame (radians). strength removes the second motif at zero, wear and deposit are local
 * exposure controls, and alternate colour keys mix only the reflectance ramp. */
export function phDefinitions(entry: CatalogEntry): readonly MaterialDefinition[] {
  if (!entry.palette || entry.roughness === null || entry.contrast === null)
    throw new Error('Missing reference statistics for ' + entry.id)
  const source = dimensionsOf(entry)
  const { leaf } = source
  const contrast = Math.min(1, entry.contrast * 6)
  const primary = motif(entry.primary, leaf),
    secondary = motif(entry.secondary, '')
  const definitions = new Set([primary, secondary])
  const registration = entry.microstructure?.registration
  const courses = registration?.courses
  const bonded = primary === patterns.joint ? courses : undefined
  const dims = bonded
    ? { ...source, pitchM: bonded.widthM, aspect: bonded.widthM / bonded.heightM }
    : source
  const { aspect, pitchM, detailM, depthM, cloudM } = dims
  const joint = entry.primary === 'joint'
  const opening = entry.join === 'open'
  const coat = entry.join === 'cover'
  const paint = entry.condition.includes('painted')
  const rust = entry.condition.includes('rusted')
  const wet = leaf === 'Wet Mud'
  const measured = entry.measure
  const metal = measured?.metal ?? (entry.response.includes('conductor') ? 1 : 0)
  const polished = entry.join === 'polish'
  const angle =
    measured?.orientation != null
      ? (joint ? 0 : Math.PI / 2) - measured.orientation
      : entry.direction === null
        ? 0
        : entry.direction - Math.PI / 2
  const inputs: Controls = {
    seed: seedPort,
    pitchM: metres(pitchM),
    detailM: metres(detailM),
    depthM: number('m', 0.000001, 1000, depthM),
    direction: number('rad', -2 * Math.PI, 2 * Math.PI, registration?.direction ?? angle),
    strength: ratio(opening ? 1 : coat ? 0.9 : 0.74 + contrast * 0.21),
    roughness: ratio(entry.roughness),
  }
  const compose: Call[] = [
    ...(registration?.elongation
      ? [
          call('transform', 'oriented', { angle: arg('direction'), scale: [1, 1], offsetM: [0, 0] }),
          call('transform', 'frame', {
            at: ref('oriented'),
            angle: 0,
            scale: [1, 1 / registration.elongation],
            offsetM: [0, 0],
          }),
        ]
      : [
          call('transform', 'frame', {
            angle: arg('direction'),
            scale: [1, joint ? 1 : 1 / aspect],
            offsetM: [0, 0],
          }),
        ]),
    layer(primary, 'layout', ref('frame'), dims, contrast, bonded),
  ]
  let at = ref('frame')
  if (entry.join === 'inside') {
    if (primary.outputs.local) at = ref('layout', 'local')
    else {
      compose.push(call('repeat', 'piece', { at, periodM: [arg('pitchM'), arg('pitchM')] }))
      at = ref('piece')
    }
  }
  if (opening || leaf === 'Denim' || leaf === 'Oak Veneer') {
    compose.push(
      call('transform', 'cross', {
        at,
        angle: leaf === 'Denim' ? Math.PI / 4 : Math.PI / 2,
        scale: [1, 1],
        offsetM: [0, 0],
      }),
    )
    at = ref('cross')
  }
  compose.push(
    layer(secondary, 'ornament', at, dims, contrast),
    noise('cloudField', ref('frame'), cloudM, 146, 4),
    smooth('mottle', ref('cloudField'), -0.68, 0.68),
    // Preserve broad changes in tone after the finer grain falls below a pixel.
    noise(
      'washField',
      ref('frame'),
      Math.max(cloudM, (entry.extentM ? Math.max(...entry.extentM) : pitchM) * 0.36),
      149,
      3,
    ),
    smooth('wash', ref('washField'), -0.75, 0.75),
    blend('cloud', ref('mottle'), ref('wash'), 0.19 + 0.2 * (measured?.axis ?? 0.5)),
    blend('body', ref('layout', 'profile'), ref('cloud'), joint ? 0.09 : 0.27),
    scale('bed', ref('body'), 0.27, 0.73),
  )
  const { active, fill, height } = join(entry, compose)
  let relief = height
  if (
    entry.condition.includes('cracked') &&
    entry.secondary !== 'fissure' &&
    entry.primary !== 'fissure'
  ) {
    definitions.add(patterns.fissure)
    inputs.cracking = ratio(0.16)
    compose.push(
      {
        use: patterns.fissure.use,
        options: {
          as: 'fracture',
          at: ref('frame'),
          seed: arg('seed'),
          pitchM: cloudM,
          driftM: cloudM * 0.32,
          bendM: cloudM * 0.048,
          fineM: cloudM * 0.25,
          aperture: 0.041,
        },
      },
      math('split', 'multiply', ref('fracture', 'fill'), arg('cracking')),
      math('fractured', 'subtract', relief, ref('split')),
      scale('bounded', ref('fractured'), 0, 1),
    )
    relief = ref('bounded')
  }
  const worn = entry.condition.includes('worn')
  const damaged = entry.condition.includes('damaged')
  const age = entry.condition.includes('weathered')
  if (damaged || worn || age) {
    inputs.wear = ratio(Math.min(1, (worn ? 0.31 : 0) + (damaged ? 0.46 : 0) + (age ? 0.19 : 0)))
    compose.push(
      noise('wearField', ref('frame'), cloudM * 0.37, 18),
      math('contact', 'add', ref('wearField'), ref('layout', 'profile')),
      smooth('abrasion', ref('contact'), 0.55, 1.1),
      math('wear', 'multiply', ref('abrasion'), arg('wear')),
      scale('worn', ref('wear'), 0, damaged ? 0.095 : 0.024),
      math('abraded', 'subtract', relief, ref('worn')),
      scale('clamped', ref('abraded'), 0, 1),
    )
    relief = ref('clamped')
  }
  // Erosion exposes the substrate below the shoulders. Couple the optical response
  // to this same neighbourhood, without adding AO to the pigment.
  const delta = measured?.roughDelta ?? 0.09
  const roughBias = Math.min(0.19, Math.max(0.038, Math.abs(delta) * 1.1)) * (delta < 0 ? -1 : 1)
  const averageAO = measured?.occlusion ?? 0.87
  const aoRange = Math.min(0.36, 1 - averageAO)
  compose.push(
    blend('dye', ref('body'), ref('layout', 'fill'), joint ? 0.33 : 0.12),
    scale('tonalShare', active, 0, entry.join === 'inlay' ? 0.87 : polished || coat ? 0 : 0.36),
    blend('tone', ref('dye'), ref('ornament', 'profile'), ref('tonalShare')),
    blend('rubbing', relief, ref('cloud'), 0.32),
    scale('roughSpread', ref('rubbing'), roughBias, -roughBias),
    math('grainFinish', 'add', arg('roughness'), ref('roughSpread')),
    scale('roughShift', active, 0, polished ? -0.29 : coat ? 0 : entry.join === 'cut' ? 0.13 : -0.046),
    math('lobe', 'add', ref('grainFinish'), ref('roughShift')),
    ...(inputs.wear
      ? [
          scale('scratch', ref('wear'), 0, damaged ? 0.08 : -0.13),
          math('rubbed', 'add', ref('lobe'), ref('scratch')),
        ]
      : []),
    scale('roughness', ref(inputs.wear ? 'rubbed' : 'lobe'), 0, 1),
    scale('cavity', relief, Math.max(0, averageAO - aoRange), averageAO + aoRange),
  )
  const color = colorRamp(entry, inputs, compose, ref('tone'))
  // Masked conductors use the same woven or chipped profile as the solid surface.
  const spread = Math.min(metal, 1 - metal)
  if (spread > 0) compose.push(scale('conductor', ref('body'), metal - spread, metal + spread))
  compose.push(
    call('surface', 'base', {
      color,
      roughness: ref('roughness'),
      metallic: spread > 0 ? ref('conductor') : metal,
      occlusion: ref('cavity'),
      relief,
      depthM: arg('depthM'),
    }),
  )
  let result = ref('base')
  if (coat) {
    const pigment = rust ? [0.3, 0.09, 0.026] : entry.palette![paint ? 2 : 1]
    const rise = depthM * (paint ? 0.16 : 0.32)
    compose.push(
      blend('coatingTone', ref('ornament', 'profile'), ref('cloud'), 0.31),
      call('pigment', 'coatingColor', {
        dark: entry.palette![0],
        light: pigment,
        mask: ref('coatingTone'),
      }),
      call('surface', 'coating', {
        color: ref('coatingColor'),
        roughness: wet ? 0.09 : rust ? 0.89 : arg('roughness'),
        metallic: 0,
        occlusion: 1,
        relief: ref('ornament', 'profile'),
        depthM: rise,
      }),
      call('coat', 'layer', {
        base: result,
        top: ref('coating'),
        share: active,
        follow: paint ? 0.97 : 0.64,
        riseM: rise,
      }),
    )
    result = ref('layer')
  }
  result = exposure(entry, dims, compose, inputs, result)
  if (entry.adjustment) {
    const { fit, response, ...options } = entry.adjustment
    compose.push(
      ...heightBand(entry, arg('seed'), arg('direction')),
      call('displace', 'contour', { from: result, amount: ref('frequency'), ...options }),
      call('calibrate', 'finishFit', { from: ref('contour'), fit, ...(response && { response }) }),
    )
    result = ref('finishFit')
  }
  if (entry.microstructure) {
    if (!entry.adjustment) throw new Error('Detail requires the physical finish frame')
    const accepts = (pattern: MaterialDefinition) =>
      pattern === patterns.joint || pattern === patterns.patch
    const zones = [
      ...(accepts(primary) ? [ref('layout', 'fill')] : []),
      ...(accepts(secondary) ? [ref('ornament', 'fill')] : []),
    ]
    if (courses) {
      // Reuse the connected relief if it is already a running bond. Boards
      // and panels carry the same joint across the direction of the fibres.
      let face = ref('layout', 'fill')
      if (!bonded) {
        definitions.add(patterns.joint)
        compose.push(
          call('transform', 'courseFrame', {
            at: ref('bandFrame'),
            angle: -Math.PI / 2,
            scale: [1, 1],
            offsetM: [courses.widthM / 2, 0],
          }),
          {
            use: patterns.joint.use,
            options: {
              as: 'courses',
              at: ref('courseFrame'),
              seed: arg('seed'),
              pitchM: courses.widthM,
              heightM: courses.heightM,
              shift: courses.shift,
              gapM: courses.gapM,
              bevelM: courses.bevelM,
              chipM: courses.chipM,
            },
          },
        )
        face = ref('courses', 'fill')
      }
      result = layCourses(courses, result, face, compose)
    }
    if (entry.microstructure.toneCurve) {
      compose.push(
        call('calibrate', 'registeredTone', {
          from: result,
          fit: {
            luminance: entry.microstructure.toneCurve,
            roughness: [
              [0, 0],
              [1, 1],
            ],
            saturation: 1,
            gains: [1, 1, 1],
          },
        }),
      )
      result = ref('registeredTone')
    }
    if (entry.microstructure.grainStretch) {
      compose.push(
        call('transform', 'grainFrame', {
          at: ref('bandFrame'),
          angle: 0,
          scale: [1, 1 / entry.microstructure.grainStretch],
          offsetM: [0, 0],
        }),
      )
    }
    definitions.add(detailBand)
    result = addDetail(
      entry.microstructure,
      {
        from: result,
        at: ref(entry.microstructure.grainStretch ? 'grainFrame' : 'bandFrame'),
        longWave: ref('frequency'),
        broadZone: ref('cloud'),
        zones,
      },
      compose,
      inputs,
    )
    if (entry.microstructure.region)
      result = finishRegions(entry.microstructure.region, result, courses, !!bonded, compose)
  }
  if (opening) {
    compose.push(call('coverage', 'perforated', { from: result, mask: fill }))
    result = ref('perforated')
  }
  const definition: MaterialDefinition = {
    use: entry.use,
    inputs,
    body: { version: 1, compose },
    outputs: { value: result, fill, profile: relief, detail: active },
  }
  return [...definitions, definition]
}
