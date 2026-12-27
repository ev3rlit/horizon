import { temporalResolve } from '@everlight/rendering/features'

// Source-pinned separately from the scene, input and sample locations.
export const resolveFloor = () => temporalResolve({ freshBackground: true, limitMovingHighlights: true })
