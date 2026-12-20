import { compilePlayheadResult, playheadOptions } from '../animation/playhead.js'
import { defineFeatureResult } from '../composition/library.js'
import { map, pipe } from '../result.js'
import { compileMeterResult, meterSchema, rms } from './audio.js'
import { compileMotionResult, motionOptions } from './motion.js'

/** Hosts may add any feature to their own library. Registrations create
 * ordinary ECS fragments and never open a device or run the simulation. */
export const domainFeatures = Object.freeze({
  playhead: defineFeatureResult(
    playheadOptions.describe('Control a local animation clock with explicit game triggers.'),
    (options) =>
      pipe(
        compilePlayheadResult({ kind: 'playhead', version: 1, ...options }),
        map((plan) => plan.entity),
      ),
  ),
  audioMeter: defineFeatureResult(
    meterSchema
      .omit({ kind: true, version: true })
      .extend({ analysis: meterSchema.shape.analysis.default(rms()) })
      .describe('Receive normalized audio levels from RMS or peak measurements.'),
    (options) =>
      pipe(
        compileMeterResult({ kind: 'meter', version: 1, ...options }),
        map((plan) => plan.entity),
      ),
  ),
  verticalBody: defineFeatureResult(
    motionOptions.describe('Integrate height and velocity under a nonnegative gravity magnitude.'),
    (options) =>
      pipe(
        compileMotionResult({ kind: 'verticalBody', version: 1, ...options }),
        map((plan) => plan.entity),
      ),
  ),
})
