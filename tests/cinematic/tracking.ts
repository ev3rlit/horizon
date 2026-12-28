import { compile, derive, rig } from '../../packages/engine/src/cinematic/index.js'
import { cubicRail } from '../../packages/engine/src/camera/index.js'
import { get, scene, presets } from './fixture.js'

// Move out and back in the subject's frame. Preserve the baseline world rail for the file recovery control.
const points = get(cubicRail([0, 0, 8], [-0.85, 0.5, 7], [0.85, 0.5, 7], [0, 0, 8]))
const flight = rig('trackingRail', {
  mode: 'rail',
  verticalRad: Math.atan(0.5) * 2,
  damping: 0,
  up: [0, 1, 0],
  offset: [0, 0, 8],
  rail: points.map(([x, y, z]) => [x, y, z]),
  pathSpace: 'target',
  pathEase: 'smoothstep',
})
export const tracking = get(compile(get(derive(scene, 'flight', flight)), presets))
