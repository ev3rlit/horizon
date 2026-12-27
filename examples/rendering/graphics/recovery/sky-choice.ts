import { temporalResolve } from '@everlight/rendering/features'

export const skyResolve = () =>
  temporalResolve({ freshBackground: true, limitMovingHighlights: true, thinGeometryOnly: true })
