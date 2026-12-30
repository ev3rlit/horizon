import * as operation from 'everlight-engine/operation'
import { add as plus, mul, type Vector } from 'everlight-engine/geometry'
import type { Field } from '@everlight/deformation'

// One expression over two algebras. The saved recipe and the dense CPU mapping
// both read the same carry and profile weights from the original point.
function section<S, V>(math: {
  add: (a: V, b: V) => V
  scale: (v: V, k: S) => V
  product: (a: S, b: S) => S
  minusOne: (v: S) => S
}) {
  return (p: { carry: S; wall: S; radial: V }, u: { travel: V; width: S }) =>
    math.add(
      math.scale(u.travel, p.carry),
      math.scale(p.radial, math.product(p.wall, math.minusOne(u.width))),
    )
}
const expression = section<operation.Operation<number>, operation.Operation<Vector>>({
  add: operation.vector.add,
  scale: operation.vector.scale,
  product: operation.math.multiply,
  minusOne: (v) => operation.math.subtract(v, 1),
})
export const span: Field = (p, u) => expression(p, { travel: u.travel, width: u.width })
export const spanAt = section<number, Vector>({
  add: plus,
  scale: mul,
  product: (a, b) => a * b,
  minusOne: (x) => x - 1,
})
