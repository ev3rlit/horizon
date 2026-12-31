import type { Operand, OutputOf } from '../composition/record-language.js'
import { standardAlgebra } from '../composition/algebra.js'
import type { Result } from '../result.js'
import { kernels } from './kernels.js'
import type { Declaration } from './normal.js'
import { compileWith, type Plan, type CompileOptions, type Inputs } from './plan.js'

/** Check and link an operation once. Nothing is read or calculated. A mistake
 * is returned with the path of the expression that contains it. */
export function compile<T, const I extends Inputs = {}>(
  declaration: Declaration<T>,
  options?: CompileOptions<I>,
): Result<Plan<T, I>>
export function compile<const O extends Operand, const I extends Inputs = {}>(
  declaration: O,
  options?: CompileOptions<I>,
): Result<Plan<OutputOf<O>, I>>
export function compile(declaration: Declaration | Operand, options: CompileOptions = {}) {
  return compileWith(declaration, options, { algebra: standardAlgebra, ports: kernels })
}
