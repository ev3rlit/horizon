import * as operation from 'everlight-engine/operation'
import type { Field } from '@everlight/deformation'

/** Carry a section along a path independently of its change of thickness. */
export const extend: Field = (p, u) => operation.vector.scale(u.travel, p.carry)
export const profile: Field = (p, u) =>
  operation.vector.scale(p.radial, operation.math.multiply(p.wall, operation.math.subtract(u.width, 1)))
export const add =
  (a: Field, b: Field): Field =>
  (p, u) =>
    operation.vector.add(a(p, u), b(p, u))
export const span = add(extend, profile)
