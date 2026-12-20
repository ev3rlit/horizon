import { z } from 'zod'
import { domainFeatures } from '../src/engine/domains'
import {
  add,
  below,
  boost,
  bounds,
  component,
  defineFeature,
  derive,
  emit,
  entity,
  event,
  every,
  increment,
  library,
  matching,
  minimum,
  multiply,
  ref,
  rule,
  seconds,
  system,
  when,
} from '../src/engine/composition'
import { polarWalk } from '../src/level/composition'
import { meridian } from '../src/meridian/composition'
import type { Catalogs } from '../src/engine/game-data'
import { contactLab, forceSchema } from './contacts'

export const traveller = defineFeature(
  z
    .strictObject({
      id: z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,63}$/),
      heat: z.number().min(0).max(100),
      pace: z.number().positive(),
      insulation: z.number().nonnegative().default(20),
      shelterSeconds: z.number().min(0.001).max(86400).default(3),
    })
    .describe('A traveller slows down in the cold. Shelter temporarily improves insulation.'),
  ({ id, heat, pace, insulation, shelterSeconds }) =>
    entity(
      id,
      component('heat', heat, bounds(0, 100)),
      component('insulation', 0),
      derive('warmth', add(ref('heat'), ref('insulation'))),
      component('pace', pace),
      derive('speed', multiply(ref('pace'), minimum(1, multiply(ref('warmth'), 0.02)))),
      rule('shelter', when(event('shelter'), boost('insulation', insulation, seconds(shelterSeconds)))),
      when(below(ref('warmth'), 45), emit('cold', ref('speed'))),
    ),
)
export const crosswind = defineFeature(
  z
    .strictObject({
      interval: z.number().min(0.001).max(86400),
      cooling: z.number().nonnegative(),
    })
    .describe('Cool every entity with a heat component at regular intervals.'),
  ({ interval, cooling }) =>
    system('Crosswind', matching('heat'), when(every(seconds(interval)), increment('heat', -cooling))),
)

export const featuresFor = (data: Catalogs) =>
  library({
    traveller,
    crosswind,
    meridian: defineFeature(
      z
        .strictObject({ material: z.enum(['sand', 'mud', 'snow']) })
        .describe('Sun, stride, contact and material audio.'),
      ({ material }) => meridian(material),
    ),
    polarRelay: defineFeature(
      z.strictObject({}).describe('Snow depth, packing, gait and footprints on the winter deck.'),
      () => polarWalk,
    ),
    deformationLab: defineFeature(
      z
        .strictObject({ force: forceSchema })
        .describe(
          'Boot, tire and round press. Force in newtons, drag distance in metres, hold time in seconds.',
        ),
      ({ force }) => contactLab(data, force),
    ),
    ...domainFeatures,
  })
