import { z } from 'zod'

const ratio = z.number().min(0).max(1)
const rgb = z.tuple([ratio, ratio, ratio]).readonly()
export type RGB = z.output<typeof rgb>
const ramp = z
  .array(z.tuple([ratio, ratio]).readonly())
  .min(1)
  .max(17)
  .readonly()
const nonnegative = z.number().min(0)
const measured = z
  .strictObject({
    pitchM: z.number().positive().nullable(),
    grainM: z.number().positive().nullable(),
    orientation: z.number().nullable(),
    axis: ratio,
    area: ratio,
    wavelenM: z.number().positive(),
    cloudM: z.number().positive(),
    metal: ratio,
    occlusion: ratio.nullable(),
    roughDelta: z.number().nullable(),
    connectivity: ratio.optional(),
    stagger: ratio.optional(),
  })
  .readonly()
const adjustment = z
  .strictObject({
    gain: nonnegative.max(1000),
    amplitudeM: nonnegative.max(1000),
    datumM: z.number().min(-1000).max(1000),
    response: z
      .strictObject({
        scale: nonnegative.max(16),
        slope: z.number().min(-64).max(64),
        bias: z.number().min(-80).max(80),
      })
      .readonly()
      .optional(),
    fit: z
      .strictObject({
        luminance: ramp,
        roughness: ramp,
        saturation: nonnegative,
        gains: z.tuple([nonnegative, nonnegative, nonnegative]).readonly(),
      })
      .readonly(),
  })
  .readonly()
const spacing = z.number().min(0.00001).max(100000)
const courses = z
  .strictObject({
    widthM: spacing,
    heightM: spacing,
    gapM: spacing,
    bevelM: spacing,
    chipM: spacing,
    shift: ratio,
    seam: rgb,
    ink: ratio,
    reliefM: z.number().min(-1000).max(1000),
    reliefShare: ratio,
  })
  .readonly()
const registration = z
  .strictObject({
    direction: z
      .number()
      .min(-Math.PI * 2)
      .max(Math.PI * 2),
    elongation: z.number().min(1).max(12).optional(),
    courses: courses.optional(),
  })
  .readonly()
export type Courses = z.output<typeof courses>
const colors = z.tuple([rgb, rgb, rgb]).readonly()
const run = z
  .strictObject({
    period: z.number().int().min(2).max(12),
    width: z.number().int().min(1).max(11),
  })
  .refine((v) => v.width < v.period)
  .readonly()
const finishRegion = z
  .strictObject({
    source: z.enum(['course', 'body', 'channel']),
    pigment: z.strictObject({ colors, share: ratio, run: run.optional() }).readonly().optional(),
    depthM: z.number().min(-1000).max(1000).optional(),
  })
  .refine((v) => (v.pigment || v.depthM) && (!v.pigment?.run || v.source === 'course'))
  .readonly()
export type FinishRegion = z.output<typeof finishRegion>
export const microstructureSchema = z
  .strictObject({
    registration: registration.optional(),
    region: finishRegion.optional(),
    toneCurve: ramp.optional(),
    grainStretch: z.number().min(1).max(12).optional(),
    lumaSizeM: spacing,
    lumaDetail: ratio,
    lumaGain: ratio,
    fade: z.number().min(0.00001).max(1).optional(),
    pigment: z.tuple([rgb, rgb, rgb]).readonly(),
    normalSizeM: spacing,
    normalDepthM: nonnegative.max(1000),
    normalGain: ratio,
    reliefGain: nonnegative.max(1000),
    restoreM: nonnegative.max(1000).optional(),
    smoothZone: z.literal(true).optional(),
    foundation: z
      .strictObject({
        sizeM: spacing,
        gain: ratio,
        amplitudeM: nonnegative.max(1000),
      })
      .readonly()
      .optional(),
    datumM: z.number().min(-1000).max(1000),
  })
  .refine((value) => !value.restoreM || !value.foundation, 'Expected one long wave')
  .readonly()
export type Microstructure = z.output<typeof microstructureSchema>

const word = z.string().trim().min(1)

/** Search and authoring data only. No functions are expanded while browsing. */
export const catalogEntrySchema = z
  .strictObject({
    id: z.string().regex(/^[\w-]+$/),
    use: z.string().regex(/^catalog\.(ph|x)\.[\w-]+@1$/),
    label: word,
    family: word,
    route: word,
    category: word,
    primary: word,
    secondary: word,
    join: word,
    metric: word,
    condition: z.array(word).readonly(),
    response: z.array(word).nonempty().readonly(),
    compareId: word,
    extentM: z.tuple([z.number().positive(), z.number().positive()]).readonly().nullable(),
    measure: measured.optional(),
    adjustment: adjustment.optional(),
    microstructure: microstructureSchema.optional(),
    palette: colors.nullable(),
    roughness: ratio.nullable(),
    pitchM: z.number().positive().nullable(),
    direction: z.number().nullable(),
    contrast: z.number().nonnegative().nullable(),
    colors: z.record(z.string(), colors).readonly(),
  })
  .readonly()
export type CatalogEntry = z.output<typeof catalogEntrySchema>
