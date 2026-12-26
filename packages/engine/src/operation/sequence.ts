import { sameData } from '../declarations.js'
import { read, type Operation, type Value } from '../composition/record-language.js'
import type { Sequence } from '../composition/record-plan.js'
import { isNode } from '../composition/record-tree.js'
import * as collection from './collection.js'
import { normalize } from './normal.js'
import { analyzePrefix } from './optimizer.js'
import type { Inputs } from './plan.js'

// Compare the complete bound body, including its references, against the
// authoring library. Saved documents are editable and carry no trusted hints.
const left = read<number[]>('input.left')
const right = read<number[]>('input.right')
function pattern(source: Operation) {
  const root = normalize(source, new Set(['left', 'right'])).document.value
  return (node: Extract<Value, { let: string }>) =>
    isNode(root) && 'let' in root && root.let === node.let && sameData(root.in, node.in)
}
function bodies() {
  return {
    partition: pattern(collection.partition(left, true)),
    zip: pattern(collection.zip(left, right)),
    intersection: pattern(collection.intersection(left, right)),
    difference: pattern(collection.difference(left, right)),
  }
}
let patterns: ReturnType<typeof bodies> | undefined

function argument(value: Value, op: string, position: number) {
  return isNode(value) && 'op' in value && value.op === op ? value.args[position] : null
}

function bound(root: Extract<Value, { let: string }>): Sequence | undefined {
  const { value, in: body } = root
  if (!isNode(body)) return
  if ('by' in body && isNode(body.by) && 'by' in body.by) {
    const start = argument(body.by.from, 'range', 0)
    const size = argument(start, 'mul', 1)
    if (
      typeof size === 'number' &&
      Number.isSafeInteger(size) &&
      size > 0 &&
      pattern(collection.chunk(left, size))(root)
    )
      return { kind: 'chunk', consumer: root, size }
    return
  }
  if (!isNode(value)) return
  const shapes = (patterns ??= bodies())
  if ('select' in value && value.select === 'map' && isNode(value.by) && 'fields' in value.by) {
    const { fields } = value.by
    if (
      Object.keys(fields).length === 2 &&
      Object.hasOwn(fields, 'pass') &&
      sameData(fields.item, { read: value.as }) &&
      'fields' in body &&
      sameData(Object.keys(body.fields), ['passed', 'failed']) &&
      shapes.partition(root)
    )
      return { kind: 'partition', consumer: root, tagged: value, predicate: fields.pass }
    return
  }
  if (!('op' in value) || value.op !== 'array' || value.args.length !== 2) return
  if (shapes.zip(root)) return { kind: 'zip', consumer: root }
  // Retain the original distinct operators on *both* sides for validation,
  // ordering, signed zero and diagnostics. Only the nested search changes.
  if ('let' in body && isNode(body.in) && 'by' in body.in) {
    for (const kind of ['intersection', 'difference'] as const) {
      if (!shapes[kind](root)) continue
      const filter = body.in
      const some = kind === 'intersection' ? filter.by : argument(filter.by, 'not', 0)
      if (isNode(some) && 'select' in some)
        return { kind, consumer: filter, left: filter.from, right: some.from }
    }
  }
}

export function analyzeSequence(root: Value, schemas: Inputs) {
  if (!isNode(root)) return
  if ('let' in root) return bound(root)
  if (!('op' in root) || root.op !== 'not' || root.args.length !== 1) return
  const test = root.args[0]
  if (
    !isNode(test) ||
    !('by' in test) ||
    test.select !== 'some' ||
    !isNode(test.by) ||
    !('op' in test.by) ||
    test.by.op !== 'not'
  )
    return
  const prefix = analyzePrefix(test, schemas)
  if (prefix) return { kind: 'every' as const, prefix }
}
