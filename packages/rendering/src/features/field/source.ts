import { z } from 'zod'
import { checkTree, defineCall } from '../../engine'
import { same } from '../../ir/data'
import { fail } from '../../ir/fault'
import { idSchema } from '../../ir/schema'
import { declareField } from './declare'
import { fields } from './fields'
import { fieldNode, toField, operatorOf, type Operator, type SpatialField } from './node'

const width = z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)])
const space = z.enum(['world', 'world-xz'])
const pair = z.tuple([z.number(), z.number()])
const vector = z.array(z.number()).min(1).max(4).readonly()
const node = z.strictObject({
  kind: z.literal('spatialField'),
  op: idSchema,
  width,
  space: z.enum(['volume', 'ground']),
  args: z.array(z.unknown()).max(4).readonly(),
  values: z.unknown().optional(),
})
const options = z.strictObject({
  operatorVersion: z.literal(1),
  id: idSchema,
  field: z.union([z.number(), vector, node]),
  contract: z.strictObject({
    range: pair.refine(([lo, hi]) => lo < hi).readonly(),
    unit: z.string().min(1).optional(),
    slot: z.boolean().optional(),
    space: space.optional(),
    description: z.string().optional(),
    sampling: z.number().nonnegative().optional(),
    version: z.int().positive().optional(),
  }),
})

// Reuse the public constructors to check widths, positions, operator arguments and derived
// lattice data. No operator is looked up by an unchecked property name from the document.
function readNode(
  input: unknown,
  path: (string | number)[],
  extensions: ReadonlyMap<string, FieldSourceOperator>,
): SpatialField {
  const data = node.parse(input)
  const { op, values } = data
  const args = data.args.map((arg, i) => readNode(arg, [...path, 'args', i], extensions))
  const [x, y, t] = args
  function requireArity(count: number) {
    if (args.length !== count)
      fail('field', [...path, 'args'], 'Wrong field arity', { op, count }, 'validation')
  }
  function scalar(item: SpatialField) {
    if (item.op !== 'constant' || item.width !== 1)
      fail('field', path, 'Expected a constant scalar operand', { op }, 'validation')
    return z.tuple([z.number()]).parse(item.values)[0]
  }
  function build(): SpatialField {
    switch (op) {
      case 'absolute':
      case 'floor':
      case 'fract':
      case 'exponential':
      case 'logarithm':
      case 'sine':
        requireArity(1)
        return fields[op](x)
      case 'length':
      case 'normalize':
        requireArity(1)
        return fields[op](x)
      case 'add':
      case 'subtract':
      case 'divide':
      case 'multiply':
      case 'minimum':
      case 'maximum':
      case 'step':
      case 'dot':
        requireArity(2)
        return fields[op](x, y)
      case 'power':
        requireArity(2)
        return fields.power(x, scalar(y))
      case 'smooth':
      case 'clamp':
        requireArity(3)
        return fields[op](x, scalar(y), scalar(t))
      case 'mix':
        requireArity(3)
        return fields.mix(x, y, t)
      case 'smoothMinimum':
        requireArity(3)
        return fields.smoothMinimum(x, y, scalar(t))
      case 'components':
        requireArity(1)
        return fields.component(x, z.enum(['x', 'y', 'z', 'w']).parse(values))
      case 'join':
        return fields.join(...args)
      case 'piece': {
        requireArity(2)
        if (x.width !== 1 || y.width !== 1)
          fail('field', path, 'Curve operands must be scalar', { op }, 'validation')
        const piece = z
          .strictObject({ from: z.number(), c: z.array(z.number()).length(4) })
          .parse(values)
        return fieldNode('piece', 1, args, piece)
      }
      case 'shift':
      case 'drape':
        requireArity(2)
        if (op === 'shift' ? y.width !== 3 : y.width !== 1 || y.space !== 'ground')
          fail('field', path, 'Invalid displacement or drape height', { op }, 'validation')
        return fieldNode(op, x.width, args, undefined, op === 'drape' ? 'ground' : undefined)
    }
    const extension = extensions.get(op)
    if (extension) {
      z.object({ version: z.literal(extension.version) }).parse(values)
      const restored = extension.restore(args, values)
      if (!same(restored.args, args))
        fail(
          'field',
          [...path, 'args'],
          'Restored operands disagree with the source',
          { op },
          'validation',
        )
      return restored
    }
    requireArity(0)
    switch (op) {
      case 'constant':
        return toField(vector.parse(values))
      case 'coordinate':
        return values === 'y' ? fields.altitude() : fields.coordinate(z.enum(['x', 'z']).parse(values))
      case 'input':
        return fields.input(z.object({ id: idSchema }).parse(values).id, data.width)
      case 'slot': {
        const v = z.object({ id: idSchema, space }).parse(values)
        return fields.slot(v.id, { width: data.width, space: v.space })
      }
      case 'raster': {
        const v = z
          .object({
            id: idSchema,
            channel: z.int().nonnegative(),
            filter: z.enum(['nearest', 'linear', 'cubic']),
          })
          .parse(values)
        return fields.raster(v.id, { width: data.width, channel: v.channel, filter: v.filter })
      }
      case 'rasterGradient': {
        const v = z.object({ id: idSchema, channel: z.int().nonnegative() }).parse(values)
        return fields.rasterGradient(v.id, v.channel)
      }
      case 'offset':
        return fields.offset(...pair.parse(values))
      case 'path':
        return fields.path(z.array(pair).parse(values)).side.args[0]
      case 'noise':
      case 'cells': {
        const sizeAndSeed = z.object({ size: z.number().positive(), seed: z.int() })
        const v = sizeAndSeed.parse(values)
        for (let turn = 0; turn < 4; turn++) {
          const restored =
            op === 'noise'
              ? fields.noise({
                  ...v,
                  turn,
                  space: data.space,
                  basis: z.object({ basis: z.enum(['gradient', 'value']) }).parse(values).basis,
                })
              : fields.cells({
                  ...v,
                  turn,
                  jitter: z.object({ jitter: z.number() }).parse(values).jitter,
                }).distance.args[0]
          if (same(restored.values, values)) return restored
        }
        return fail('field', [...path, 'values'], 'Unexpected lattice data', { op }, 'validation')
      }
      default:
        return fail('unknownOperator', [...path, 'op'], 'Unknown field operator', { op }, 'validation')
    }
  }
  const restored = build()
  if (
    restored.op !== op ||
    restored.width !== data.width ||
    restored.space !== data.space ||
    !same(restored.values, values)
  )
    fail(
      'field',
      path,
      'The declared width, space or values disagree with the operator',
      { op },
      'validation',
    )
  return restored
}

/** Trusted constructor for an explicitly enabled, namespaced field operator. The
 * constructor must check arity, widths and the complete payload including values.version. */
export type FieldSourceOperator = Readonly<{
  operator: Operator
  version: number
  restore: (args: readonly SpatialField[], values: unknown) => SpatialField
}>

/** Builds an isolated field reader. Registering a CPU/shader implementation alone never
 * grants source documents permission to invoke it. */
export function sourceFieldWith(allowed: readonly FieldSourceOperator[]) {
  const extensions = new Map<string, FieldSourceOperator>()
  for (const entry of allowed) {
    const id = idSchema.parse(entry.operator.id)
    if (!id.includes('.') || extensions.has(id) || operatorOf(id) !== entry.operator)
      fail(
        'field',
        ['operators', id],
        'Expected a unique registered extension operator',
        { id },
        'validation',
      )
    z.int().positive().parse(entry.version)
    extensions.set(id, { ...entry })
  }
  return defineCall(options, ({ id, field, contract }) => {
    checkTree(field)
    const expression =
      typeof field === 'number' || Array.isArray(field)
        ? toField(field)
        : readNode(field, ['field'], extensions)
    return declareField(id, expression, contract)
  })
}

/** Registers the built-in procedural field call for both CPU sampling and shader generation. */
export const sourceField = sourceFieldWith([])
