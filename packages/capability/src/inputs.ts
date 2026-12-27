import { fields, NodeFlags, SyntaxKind as K, type Node, type Fields } from './typescript.js'
import type { Route } from './schema.js'

/** Distinguish an explicitly present undefined from an absent key. */
export const unknown = Symbol('unresolved')
type Shape = { keys: Map<string, Value>; open: boolean }
export type Value = typeof unknown | string | boolean | null | undefined | number | Shape
export type Environment = Map<Node, Value>
export const knownObject = (v: Value): v is Shape => v !== null && typeof v === 'object'
const get = (v: Value, key: string): Value =>
  !knownObject(v) ? unknown : v.keys.has(key) ? v.keys.get(key) : v.open ? unknown : undefined

export function inputState(v: Value, key: string): Route['inputs'][number] {
  return {
    key,
    state: !knownObject(v) ? 'unknown' : v.keys.has(key) ? 'present' : v.open ? 'unknown' : 'omitted',
  }
}

export function bare(node: Node): Fields {
  while (
    [
      K.ParenthesizedExpression,
      K.AsExpression,
      K.SatisfiesExpression,
      K.NonNullExpression,
      K.TypeAssertionExpression,
    ].includes(node.kind)
  )
    node = fields(node).expression
  return fields(node)
}

export function evaluator(resolve: (n: Node) => Node | undefined, modified: (n: Node) => boolean) {
  const active = new Set<Node>()
  function evaluate(node: Node | undefined, env: Environment): Value {
    if (!node || active.has(node)) return unknown
    if (env.has(node)) return env.get(node)
    active.add(node)
    try {
      return value(bare(node), env)
    } finally {
      active.delete(node)
    }
  }

  function value(n: Fields, env: Environment): Value {
    switch (n.kind) {
      case K.TrueKeyword:
        return true
      case K.FalseKeyword:
        return false
      case K.NullKeyword:
        return null
      case K.StringLiteral:
      case K.NoSubstitutionTemplateLiteral:
        return n.text
      case K.NumericLiteral:
        return Number(n.text)
      case K.ArrayLiteralExpression:
        return { keys: new Map(), open: true }
      case K.Identifier: {
        const target = resolve(n)
        if (n.text === 'undefined' && !target) return undefined
        return evaluate(target, env)
      }
      case K.Parameter:
      case K.VariableDeclaration: {
        if (modified(n) || (n.kind === K.VariableDeclaration && !(n.parent.flags & NodeFlags.Const)))
          return unknown
        return evaluate(n.initializer, env)
      }
      case K.BindingElement: {
        if (modified(n) || n.dotDotDotToken) return unknown
        const key = (n.propertyName ?? n.name).text
        const object = evaluate(n.parent.parent, env)
        const result = get(object, key)
        return result === undefined && n.initializer ? evaluate(n.initializer, env) : result
      }
      case K.PropertyAccessExpression:
        return get(evaluate(n.expression, env), n.name.text)
      case K.ObjectLiteralExpression: {
        const shape: Shape = { keys: new Map(), open: false }
        for (const prop of n.properties as Fields[]) {
          if (prop.kind === K.SpreadAssignment || prop.name.kind === K.ComputedPropertyName) {
            const spread = evaluate(prop.expression, env)
            if (spread === false || spread === null || spread === undefined) continue
            if (!knownObject(spread) || spread.open) {
              shape.open = true
              for (const k of shape.keys.keys()) shape.keys.set(k, unknown)
            }
            if (knownObject(spread)) for (const [k, v] of spread.keys) shape.keys.set(k, v)
          } else shape.keys.set(prop.name.text, evaluate(prop.initializer ?? prop.name, env))
        }
        return shape
      }
      case K.PrefixUnaryExpression: {
        const operand = evaluate(n.operand, env)
        return operand === unknown || n.operator !== K.ExclamationToken ? unknown : !operand
      }
      case K.ConditionalExpression: {
        const condition = evaluate(n.condition, env)
        return condition === unknown ? unknown : evaluate(condition ? n.whenTrue : n.whenFalse, env)
      }
      case K.BinaryExpression: {
        const left = evaluate(n.left, env)
        if (left === unknown) return unknown
        switch (n.operatorToken.kind) {
          case K.AmpersandAmpersandToken:
            return left && evaluate(n.right, env)
          case K.BarBarToken:
            return left || evaluate(n.right, env)
          case K.QuestionQuestionToken:
            return left ?? evaluate(n.right, env)
          case K.EqualsEqualsEqualsToken:
          case K.ExclamationEqualsEqualsToken: {
            const right = evaluate(n.right, env)
            if (right === unknown || knownObject(left) || knownObject(right)) return unknown
            return n.operatorToken.kind === K.EqualsEqualsEqualsToken ? left === right : left !== right
          }
        }
      }
    }
    return unknown
  }
  return evaluate
}
