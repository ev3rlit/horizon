import { freeze, canonical } from '../../ir/data'
import { operationId, operationParams, type SurfaceGraph } from '../../ir/execution-record'
import { fail } from '../../ir/fault'
import { steps, type Node, type NodeKind, type Surface } from './node'

/** Preserve input order and metadata even for unrecognised operations. Opaque
 * expressions retain their exact original code and are never run from JSON. */
export function recordSurface(surface: Surface): SurfaceGraph {
  const order = steps(surface)
  const ids = new Map(order.map((n, i) => [n, i]))
  return freeze({
    version: 1,
    result: order.length - 1,
    steps: order.map((n) => ({
      op: n.operation?.op ?? 'material.expression@1',
      args: n.args.map((a) => ids.get(a)!),
      gives: n.gives,
      params: {
        ...n.operation?.params,
        expression: n.code,
        ...(n.uses && { uses: canonical(n.uses) }),
        ...(n.uniforms && { uniforms: canonical(n.uniforms) }),
        ...(n.derives && { derives: true }),
        ...(n.role && { role: n.role }),
      },
    })),
  })
}
type Arguments<I extends readonly NodeKind[]> = { readonly [K in keyof I]: Node<I[K]> }
const expanding = new Set<string>()
/** An operator expands into ordinary typed nodes at declaration time. */
export function defineMaterialOperation<const I extends readonly NodeKind[], O extends NodeKind, P>(
  spec: Readonly<{
    id: string
    inputs: I
    output: O
    parameters: { parse(value: unknown): P }
    expand: (inputs: Arguments<I>, params: P) => Node<O>
  }>,
) {
  const op = operationId.parse(spec.id)
  return (inputs: Arguments<I>, parameters: P): Node<O> => {
    if (
      inputs.length !== spec.inputs.length ||
      inputs.some((n, i) => n.kind !== 'materialNode' || n.gives !== spec.inputs[i])
    )
      fail('materialInput', [op], 'Incorrect argument kinds.')
    if (expanding.has(op))
      fail('materialRecursion', [op], 'Recursive expansion of a material operation.')
    expanding.add(op)
    try {
      const parsed = spec.parameters.parse(parameters)
      const params = operationParams.parse(parsed)
      const result = spec.expand(inputs, parsed)
      if (result.kind !== 'materialNode' || result.gives !== spec.output)
        fail('materialOutput', [op], 'Incorrect operation result.')
      return freeze({ ...result, operation: { op, params } })
    } finally {
      expanding.delete(op)
    }
  }
}
