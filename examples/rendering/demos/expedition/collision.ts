import {
  block,
  compileController,
  controller,
  enclosure,
  point,
  post,
  space,
  stop,
} from '../../../../packages/engine/src/physics/index'
import { quantity } from '../../../../packages/engine/src/units/index'
import { rocks, type Site, type Route } from './land'

export const gate = 42
const spaceXZ = space('Northbound', 'm')
const p = (x: number, s: number) => point(spaceXZ, x, s)
const m = (metres: number) => quantity('m', metres)
const plans = {
  ford: compileController(
    controller(
      'Rover',
      spaceXZ,
      m(1.04),
      stop(),
      enclosure('ford', p(-30.04, -4.04), p(30.04, 131.04)),
      ...rocks.map((r, i) => post('rock' + i, p(r.x, r.s), m(r.radius))),
    ),
  ),
  port: compileController(
    controller(
      'Walker',
      spaceXZ,
      m(0.32),
      stop(),
      enclosure('bridge', p(-5.98, -3.32), p(5.98, 74.82)),
      block('gate', p(-3.13, gate - 0.88), p(3.13, gate + 0.88)),
      block('leftDoor', p(-6, 61.78), p(-2.43, 62.19)),
      block('rightDoor', p(2.43, 61.78), p(6, 62.19)),
      block('leftCrates', p(-6, 66.55), p(-2.72, 76.3)),
      block('rightCrates', p(2.72, 66.55), p(6, 76.3)),
    ),
  ),
}
/** The same rock centres used by the renderer define the swept obstacle set. */
export function move(route: Route, from: Site, to: Site) {
  const hit = plans[route].move(p(from.x, from.s), p(to.x, to.s))
  if (!hit.ok) throw Error(hit.error.code)
  return { x: hit.value.position.x, s: hit.value.position.z, blocked: hit.value.state !== 'arrived' }
}
