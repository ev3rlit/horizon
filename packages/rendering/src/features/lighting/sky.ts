import { z } from 'zod'
import { define } from '../../ir/compose'
import { fail } from '../../ir/fault'
import type { Document } from '../../ir/types'
import { atmosphere, skyComposite, skySlots } from '../atmosphere'
import { cloudDome, cloudLayer, cloudShadows, cloudView } from '../cloud'
import { groundFog, mediumMarch } from '../fog'
import { cascadedShadows, contactShadows, shadowMask } from '../shadow'
import { imageBasedLighting } from './environment'

/** Serializable options for registering skyLighting as one editable source call. */
export const skyLightingSchema = z.strictObject({
  weatherHz: z.number().min(0).max(120).optional(),
  domeHz: z.number().min(0.1).max(120).optional(),
  shadowHz: z.number().min(0.1).max(120).optional(),
  shadowParts: z.number().int().min(1).max(32).optional(),
  environmentHz: z.number().positive().max(60).optional(),
  cascades: z.number().int().min(1).max(6).optional(),
  resolution: z.literal(cascadedShadows.parameters.resolution.choices).optional(),
  aerialPrefixes: z.boolean().optional(),
  litBounds: z.boolean().optional(),
  sharedNoise: z.boolean().optional(),
  cacheWeatherGradients: z.boolean().optional(),
})
export type SkyOptions = Readonly<z.infer<typeof skyLightingSchema>>

/** Composes an atmosphere, clouds, sunlight, sky reflections, shadows and fog.
 * Supply lightingSlots, terrain or terrainSlots, cloudHost and shadowHost. Match terrainShadows to the cascade count. */
export function skyLighting(options: SkyOptions = {}): Document {
  const checked = skyLightingSchema.safeParse(options)
  if (!checked.success) {
    const issue = checked.error.issues[0]
    const unknown = issue.code === 'unrecognized_keys'
    const key = String(unknown ? issue.keys[0] : (issue.path[0] ?? 'options'))
    fail(
      unknown ? 'unknownParameter' : 'parameter',
      ['sky.lighting', 'parameters', key],
      issue.message,
      { feature: 'sky.lighting', parameter: key },
      'validation',
    )
  }
  const {
    weatherHz = 0,
    domeHz = 8,
    shadowHz = 8,
    shadowParts = 6,
    environmentHz = 2,
    cascades = 2,
    resolution = 512,
    aerialPrefixes = false,
    litBounds = false,
    cacheWeatherGradients = false,
  } = checked.data
  return define(
    'sky.lighting',
    skySlots(),
    atmosphere({ aerialPrefixes }),
    cloudLayer({ cacheWeatherGradients, weatherHz, sharedNoise: checked.data.sharedNoise ?? false }),
    cloudShadows({ rate: shadowHz, parts: shadowParts }),
    cloudView(),
    cloudDome({ rate: domeHz }),
    imageBasedLighting({ rate: environmentHz }),
    skyComposite(),
    cascadedShadows({ count: cascades, resolution, litBounds }),
    contactShadows(),
    shadowMask(),
    groundFog(),
    mediumMarch(),
  )
}
