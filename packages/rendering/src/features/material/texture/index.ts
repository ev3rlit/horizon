/** Reusable procedural texture definitions and composable spatial observations. @module */
import { spatialProfile as analysis, type spatialGrid } from '../../../engine'
import { graphDefinitions } from '../graph-catalog'
import {
  materialSpatialSource,
  type MaterialObservation,
  type MaterialObservationChannel,
} from '../spatial'
import type { MaterialDefinition } from '../source'
import grains from './grains.json' with { type: 'json' }
import timber from './timber.json' with { type: 'json' }
import coating from './coating.json' with { type: 'json' }
import cloth from './cloth.json' with { type: 'json' }
import scatter from './scatter.json' with { type: 'json' }

const library = { ...grains, ...timber, ...coating, ...cloth, ...scatter }
export type Name = keyof typeof library
/** Versioned names for discovery. No functions are added to the default material host. */
export const names: readonly Name[] = Object.freeze(Object.keys(library) as Name[])

/** Supply only the requested, independently editable definitions to createMaterialGraph. */
export function definitions(...uses: Name[]): MaterialDefinition[] {
  return graphDefinitions.parse(
    [...new Set(uses)].map((use) => {
      if (!Object.hasOwn(library, use)) throw new RangeError('Unknown texture definition: ' + use)
      return { use, ...library[use] }
    }),
  )
}

/** Compose with profile().outputs, or request a subset before binding expensive channels. */
export function profile() {
  const ratio = { quantity: 'ratio', unit: 'normalized' }
  const height = analysis.input('height', { quantity: 'height', unit: 'm' })
  const luminance = analysis.input('luminance', ratio)
  const roughness = analysis.input('roughness', ratio)
  return analysis.profile({
    brightness: analysis.moments(luminance),
    elevation: analysis.moments(height),
    finish: analysis.moments(roughness),
    direction: analysis.orientation(luminance),
    detail: analysis.spectrum(luminance),
    relief: analysis.spectrum(height),
    colorSeam: analysis.seam(luminance),
    heightSeam: analysis.seam(height),
    heightRoughness: analysis.correlation(analysis.pair(height, roughness)),
    heightLuma: analysis.correlation(analysis.pair(height, luminance)),
    roughnessLuma: analysis.correlation(analysis.pair(roughness, luminance)),
  })
}

const channels: readonly MaterialObservationChannel[] = [
  'height',
  'luminance',
  'roughness',
  'normalX',
  'normalY',
  'normalZ',
  'metallic',
]
/** Bind only conventional material slots required by the compiled request. */
export function bind(plan: analysis.Plan, observation: MaterialObservation) {
  const bindings: Record<string, ReturnType<typeof spatialGrid>> = {}
  for (const slot of plan.required) {
    const role = channels.find((c) => c === slot)
    if (!role) return { state: 'need', reason: 'unboundSlot', slot } as const
    const channel = materialSpatialSource(observation, role)
    if (channel.state === 'need') return { ...channel, slot }
    bindings[slot] = channel.source
  }
  return { state: 'ok', bindings } as const
}
