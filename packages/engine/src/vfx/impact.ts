import { keyframe, smoothStep, track } from '../animation/track.js'
import { seconds } from '../chrono/units.js'
import { quantity, range } from '../units/index.js'
import { appearance, parallel, particles, spray, stationary, vfx } from './schema.js'

const size = (from: number, to: number, duration: number) =>
  track('m', keyframe(seconds(0), quantity('m', from)), keyframe(seconds(duration), quantity('m', to)))
const fade = (value: number, duration: number) =>
  track(
    'normalized',
    keyframe(seconds(0), quantity('normalized', value), smoothStep()),
    keyframe(seconds(duration), quantity('normalized', 0)),
  )

export const sparks = (id = 'sparks', count = 18) =>
  particles(
    id,
    spray(count, range('m/s', 2.4, 6), quantity('deg', 68), quantity('m/s2', -9.81)),
    appearance('streak', '#ffd389', size(0.026, 0.006, 0.35), fade(1, 0.35)),
  )
export const dust = (id = 'dust', count = 9) =>
  particles(
    id,
    spray(count, range('m/s', 0.35, 1.15), quantity('deg', 84), quantity('m/s2', 0.3)),
    appearance('cloud', '#dfc9ac', size(0.03, 0.3, 0.68), fade(0.44, 0.68)),
  )
export const lightFlash = (id = 'flash') =>
  particles(id, stationary(), appearance('glow', '#fff2c4', size(0.38, 0.12, 0.09), fade(1, 0.09)))
export const shockwave = (id = 'shockwave') =>
  particles(id, stationary(), appearance('ring', '#ffdb95', size(0.04, 1.16, 0.32), fade(0.9, 0.32)))
export const decal = (id = 'decal') =>
  particles(id, stationary(), appearance('mark', '#482d24', size(0.13, 0.16, 0.95), fade(0.72, 0.95)))
export const impactVfx = (id = 'Impact') =>
  vfx(id, parallel(sparks(), dust(), lightFlash(), shockwave(), decal()))
