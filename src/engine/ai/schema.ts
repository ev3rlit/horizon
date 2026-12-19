import { z } from 'zod'
import { conditionSchema, id, type Condition } from '../composition/schema.js'
import type { Part } from '../composition/dsl.js'
import { errorCode } from '../result.js'

export type DecisionNode =
  | { kind: 'perform'; command: string }
  | { kind: 'consider'; condition: Condition; action: DecisionNode }
  | { kind: 'selector'; choices: DecisionNode[] }
  | { kind: 'onRejection'; action: DecisionNode; code: string; fallback: DecisionNode }

const node: z.ZodType<DecisionNode> = z.lazy(() =>
  z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('perform'), command: id }),
    z.strictObject({ kind: z.literal('consider'), condition: conditionSchema, action: node }),
    z.strictObject({ kind: z.literal('selector'), choices: z.array(node).min(1).max(64) }),
    z.strictObject({ kind: z.literal('onRejection'), action: node, code: errorCode, fallback: node }),
  ]),
)
export const behaviorSchema = z.strictObject({
  kind: z.literal('behavior'),
  version: z.literal(1),
  entity: id,
  root: node,
})
export type Behavior = z.infer<typeof behaviorSchema>

export const perform = (command: string): DecisionNode => ({ kind: 'perform', command })
export const consider = (condition: Condition, action: DecisionNode): DecisionNode => ({
  kind: 'consider',
  condition,
  action,
})
export const selector = (...choices: Part<DecisionNode>[]): DecisionNode => ({
  kind: 'selector',
  choices: choices.flat(),
})
export const onRejection = (
  action: DecisionNode,
  code: string,
  fallback: DecisionNode,
): DecisionNode => ({ kind: 'onRejection', code, action, fallback })
export const behavior = (entity: string, root: DecisionNode): Behavior => ({
  kind: 'behavior',
  version: 1,
  entity,
  root,
})
