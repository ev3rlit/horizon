import { Car, base, type State } from './parts'
import { wheels } from './wheels'
import { fenders, flank } from './fender'
import { nose } from './nose'
import { cabin } from './cabin'
import { interior } from './interior'

/** Assembly in drawing coordinates, with moving groups attached to their own frame. */
export function buildCar(input: Partial<State> = {}) {
  const s = { ...base, ...input }
  const car = new Car(s)
  fenders(car, s)
  flank(car)
  wheels(car)
  nose(car)
  cabin(car)
  interior(car)
  return car
}
