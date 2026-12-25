import {
  above,
  add,
  boost,
  bounds,
  chance,
  component,
  derive,
  emit,
  entity,
  equals,
  event,
  game,
  guard,
  milliseconds,
  multiply,
  P,
  payload,
  ref,
  seconds,
  set,
  sine,
  when,
} from '../packages/engine/src/composition/dsl'
import { footsteps } from './footsteps'

const filterHz = { sand: 580, snow: 935, mud: 345 }
const sun = entity(
  'Sun',
  derive('azimuth', add(-0.756, multiply(0.16, sine(seconds((2 * Math.PI) / 0.004))))),
  derive('elevation', add(0.273, multiply(0.031, sine(seconds((2 * Math.PI) / 0.003))))),
)

export function meridian(material: keyof typeof filterHz) {
  return game(
    sun,
    entity(
      'Explorer',
      component('running', 0, bounds(0, 1)),
      component('tone', filterHz[material]),
      derive('load', add(790, multiply(570, ref('running')))),
      derive('contactTime', add(0.22, multiply(-0.05, ref('running')))),
      when(event('pace'), set('running', payload())),
      // The occasional crunch is a short timbre change, never a change
      // to the physical force or the count of left and right boot prints.
      when(
        event('step'),
        guard(above(payload(), 0), chance(P(0.24), boost('tone', 115, milliseconds(85)))),
      ),
    ),
    footsteps(
      guard(above(payload(), 0), emit('grains', ref('tone'))),
      guard(equals(payload(), 0), emit('metal', 1350)),
    ),
  )
}
