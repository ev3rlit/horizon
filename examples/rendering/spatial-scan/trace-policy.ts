import { render } from '@everlight/rendering'
import * as tracing from '@everlight/rendering/tracing'
import { scanPolicy } from './sampling'

/** Keep the scene's CPU sampling law. Replace its film and add reusable reconstruction roles. */
export function scanTracePolicy(spp = 16, seed = 1306) {
  const reconstruction = render.compose(tracing.guides(), tracing.spatial())
  return render.define(
    'scan.print',
    scanPolicy(spp, seed),
    render.override(tracing.film()),
    reconstruction,
  )
}

export type LiveOptions = Readonly<{
  hybrid?: boolean
  direct?: boolean
  indirect?: boolean
  stabilize?: boolean
}>

/** Each optional estimator is an ordinary output role. Neither scene needs a separate shader. */
export function scanLivePolicy(source = scanTracePolicy(), options: LiveOptions = {}) {
  const base = tracing.interactive(source)
  return render.define(
    'scan.live',
    base,
    ...(options.hybrid ? [render.override(tracing.rasterPrimary())] : []),
    ...(options.direct ? [tracing.reservoir({ layer: 'direct' })] : []),
    ...(options.indirect ? [tracing.reservoir({ layer: 'indirect' })] : []),
    ...(options.stabilize ? [tracing.nativeResolve()] : []),
  )
}
