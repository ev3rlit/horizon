import { compilePlayheadResult, playheadOptions, playheadSource } from '../animation/playhead.js'
import { defineFeatureResult } from '../composition/library.js'
import { map, pipe } from '../result.js'
import { compileMeterResult, meterSchema, rms } from './audio.js'
import { compileMotionResult, motionOptions, motionSource } from './motion.js'

/** Hosts may add any feature to their own library. Registrations create
 * ordinary ECS fragments and never open a device or run the simulation. */
export const domainFeatures = Object.freeze({
  playhead: defineFeatureResult(
    playheadOptions.meta({
      description: 'Control a local animation clock with explicit game triggers.',
      'x-everlight-kind': 'playhead',
    }),
    (options) =>
      pipe(
        compilePlayheadResult({ kind: 'playhead', version: 1, ...options }),
        map((plan) => plan.entity),
      ),
    {
      sourcePath(path, _part, options) {
        const markers =
          options && typeof options === 'object' && 'markers' in options ? options.markers : undefined
        return playheadSource(path, 0, Array.isArray(markers) ? markers.length : 0)
      },
    },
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
    { sourcePath: (path) => (path[2] === 'components' && path[4] === 'port' ? ['clock'] : ['id']) },
  ),
  verticalBody: defineFeatureResult(
    motionOptions.describe('Integrate height and velocity under a nonnegative gravity magnitude.'),
    (options) =>
      pipe(
        compileMotionResult({ kind: 'verticalBody', version: 1, ...options }),
        map((plan) => plan.entity),
      ),
    { sourcePath: motionSource },
  ),
})
