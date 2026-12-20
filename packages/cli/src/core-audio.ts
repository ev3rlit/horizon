// Public everlight-engine/audio entry. Composition owns the output clock.
import { z } from 'zod'
import {
  musicSchema,
  stem,
  onOutput,
  crossfade,
  type MusicPart,
} from '../../../src/engine/audio/index.js'
import { seconds } from './core.js'
import { objectSchema, variant } from './schema-variants.js'

export { musicSchema, stem, onOutput, crossfade, type MusicPart }
export {
  pcm,
  type PCM,
  type MixReport,
  compileMusicResult,
  compileSoundtrackResult,
  inspectSoundtrack,
  maxOutputs,
  type MusicFrame,
  type Transition,
  inspectMusic,
  musicResult,
  removeStem,
  removeRoute,
  replaceRoute,
  maxStems,
  soundtrackSchema,
  soundtrack,
  soundtrackResult,
  type Music,
  type Soundtrack,
  type MusicPlan,
} from '../../../src/engine/audio/index.js'

export const musicParts = musicSchema.shape.parts as z.ZodArray<z.ZodType<MusicPart>>
export const musicStemSchema = variant(musicParts.element, stem('harbor'))
export const musicRouteSchema = variant(
  musicParts.element,
  onOutput('arrived', crossfade('harbor', seconds(1))),
)
export const fadeSchema = objectSchema(musicRouteSchema.shape.fade)
