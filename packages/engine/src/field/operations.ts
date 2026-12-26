import { sampleAt } from '../composition/algebra.js'
import { op, type Operand, type Operation } from '../composition/record-language.js'
import { port, type Port } from '../composition/record-plan.js'
import { lower } from '../composition/record-tree.js'
import type { Expression } from '../composition/schema.js'
import { EngineFault } from '../result.js'
import type { Field, Space } from './scalar.js'
import type { SurfacePlan, SurfacePoint } from './surface.js'

type Numeric = Operand<number>
/** Read a field at a position given by an operation. A position outside the field is rejected. */
export const sampleField = <S extends Space>(
  field: Field<S>,
  at: { space: NoInfer<S>; x: Numeric; z: Numeric },
): Operation<number> =>
  lower(
    sampleAt(field, { space: at.space, x: at.x as Expression, z: at.z as Expression }),
  ) as Operation<number>

/** Let operations read a compiled surface under a name given to compile. */
export function surfacePort(surface: SurfacePlan): Port {
  const { space } = surface.lattice
  return port<[number, number]>('query', {}, 2, () => (x, z) => {
    const point = surface.read({ space, x, z })
    if (!point.ok) throw new EngineFault(point.error)
    return point.value
  })
}
/** Position and normal of a surface at a horizontal position. The name is the one given to
 * compile for its surfacePort. */
export const readSurface = <S extends Space = Space>(
  name: string,
  x: Numeric,
  z: Numeric,
): Operation<SurfacePoint<S>> => op(name, lower(x), lower(z))
