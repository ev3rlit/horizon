import {
  add,
  component,
  derive,
  entity,
  event,
  game,
  maximum,
  minimum,
  multiply,
  bounds,
  payload,
  ref,
  related,
  relation,
  set,
  when,
} from '../packages/engine/src/composition/dsl'
import { compileGame } from '../packages/engine/src/composition/game-compiler'
import { footsteps } from './footsteps'

// The headless declaration has no dependency on scene geometry or the viewer.
export const baseWalkingSpeed = 1.62

// The depth channel of the deck is in mm. The other channel stores the
// compressed fraction. A footprint in an existing trail costs less effort.
export const polarWalk = game(
  entity(
    'Deck',
    component('depth', 0, bounds(0, 255)),
    component('packing', 0, bounds(0, 1)),
    when(event('depth'), set('depth', payload())),
    when(event('packing'), set('packing', payload())),
    derive('loose', multiply(ref('depth'), add(1, multiply(-1, ref('packing'))))),
  ),
  entity(
    'Visitor',
    relation('ground', 'Deck'),
    component('load', 1),
    derive('drag', minimum(0.33, multiply(0.0022, maximum(0, add(related('ground', 'loose'), -25))))),
    derive('speed', multiply(baseWalkingSpeed, add(1, multiply(-1, ref('drag'))))),
    derive('bob', add(0.016, multiply(0.018, ref('drag')))),
  ),
  footsteps(),
)
const plan = compileGame(polarWalk)

export function winterGait() {
  const run = plan.create()
  const readSpeed = run.reader(ref('Visitor', 'speed'))
  const depth = run.reader(ref('Deck', 'depth'))
  const packing = run.reader(ref('Deck', 'packing'))
  return {
    run,
    bob: run.reader(ref('Visitor', 'bob')),
    speed(snow: Uint8Array, index: number, amount: number) {
      const height = index >= 0 ? snow[index] * amount : 0
      const density = index >= 0 ? snow[index + 1] / 255 : 0
      if (height !== depth()) run.send('depth', height)
      if (density !== packing()) run.send('packing', density)
      return readSpeed()
    },
    imprint(amount: number) {
      return run.send('step', amount).find((effect) => effect.name === 'imprint')?.value ?? 0
    },
  }
}
