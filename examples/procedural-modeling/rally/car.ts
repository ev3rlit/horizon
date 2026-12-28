import { tooling, type Pressings } from './pressings'
import { Car, base, type State } from './parts'
import { wheels } from './wheels'
import { fenders } from './fender'
import { flank } from './flank'
import { nose } from './nose'
import { cabin } from './cabin'
import { interior } from './interior'

/** Assembly in drawing coordinates, with moving groups attached to their own frame. */
export function buildCar(input: Partial<State> = {}, kit?: Pressings) {
  const s = { ...base, ...input }
  const car = new Car(s, kit)
  fenders(car, s)
  flank(car)
  wheels(car)
  nose(car)
  cabin(car)
  interior(car)
  return car
}

/** Update the front-left patch, lip and liner without invalidating any unrelated prototype. */
export function changeWing(car: Car, s: State, preview: boolean): Car {
  if (s.wideRim !== car.state.wideRim) throw Error('Wheel change requires a new assembly')
  const next = new Car(s, car.kit)
  fenders(next, s, preview ? 'preview' : 'final')
  const updates = new Map(next.parts.map((p) => [p.id, p]))
  const parts = car.parts.map((p) => updates.get(p.id) ?? p)
  if (updates.size !== 3 || parts.filter((p) => updates.has(p.id)).length !== 3)
    throw Error('Wing owner mismatch')
  next.parts.splice(0, next.parts.length, ...parts)
  return next
}

export const buildV4 = (input: Partial<State> = {}, kit = tooling) => buildCar(input, kit)
