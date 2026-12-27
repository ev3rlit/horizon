import { isDeepStrictEqual } from 'node:util'
import { runnerImport } from 'vite'
import { render } from '@everlight/rendering'
import { createRecordingDevice } from '@everlight/rendering/device'
import { frame, temporalResolve } from '@everlight/rendering/features'
import config from './vite.config'

/** Load the original shader files through the same Vite aliases as the game. */
export async function observe(variant: string, profile: string, scope: string, example: string) {
  if (
    scope !== 'plan' ||
    example !== 'passage' ||
    !['wgsl-compute', 'glsl-raster'].includes(profile) ||
    !['default', 'temporal', 'frame-temporal'].includes(variant)
  )
    throw Error('Unknown Passage check')
  const {
    module: { plan },
  } = await runnerImport<typeof import('./scene')>('./scene.ts', {
    configFile: false,
    resolve: config.resolve,
  })
  const device = createRecordingDevice({ compute: profile === 'wgsl-compute' })
  try {
    const add =
      variant === 'default'
        ? []
        : [...(variant === 'frame-temporal' ? ['frame'] : []), 'temporalResolve']
    const compute = device.capabilities.supports.includes('compute')
    const execution = {
      checkId: 'composition',
      input: { add },
      profile: {
        backend: 'recording',
        language: device.language,
        compute,
        size: [640, 360],
        capabilities: compute ? 'recordingCapabilities' : 'drawingCapabilities',
      },
    }
    const document = !add.length
      ? plan
      : render.define('probe', plan, ...(add.includes('frame') ? [frame()] : []), temporalResolve())
    const result = render.compileResult(document, device.capabilities)
    if (result.ok) {
      const passes = result.value.passes.map((p) => p.pass.id)
      const correct =
        variant === 'default' &&
        isDeepStrictEqual(passes, [
          'surveyLand',
          'surveyWeather',
          'sky',
          'dress',
          'castShadow',
          'traveller',
          'expose',
          'shutter',
          'screen',
        ])
      return {
        execution: { ...execution, expected: ['compiled', ...passes] },
        observed: { outcome: 'compiled', facts: [{ kind: 'plan', id: 'passes', value: passes }] },
        difference: correct ? null : 'Unexpected compiled plan for ' + variant,
      }
    }
    const { code, context, phase } = result.error
    const correct =
      phase === 'compile' &&
      ((variant === 'temporal' &&
        code === 'render.unknownModule' &&
        context.id === 'frame.position' &&
        context.user === 'temporal.reprojection') ||
        (variant === 'frame-temporal' &&
          code === 'render.missingProducer' &&
          context.resource === 'scene.color' &&
          context.pass === 'temporal.prepare'))
    return {
      execution: {
        ...execution,
        expected: ['rejected', code, context.user ?? context.pass, context.id ?? context.resource],
      },
      observed: { outcome: 'rejected', facts: [{ kind: 'diagnostic', id: code, value: result.error }] },
      difference: correct ? null : 'Unexpected rejection for ' + variant + ': ' + result.error.message,
    }
  } finally {
    device.dispose()
  }
}
