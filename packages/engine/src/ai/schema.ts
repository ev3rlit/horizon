import { z } from 'zod'
import {
  conditionSchema,
  eventValueSchema,
  type EventValue,
  expressionSchema,
  id,
  type Condition,
  type Expression,
} from '../composition/schema.js'
import type { Part } from '../composition/dsl.js'
import { errorCode } from '../result.js'

const passageSchema = z.strictObject({
  kind: z.literal('passage'),
  from: z.uint32(),
  to: z.uint32(),
  command: id,
  cost: expressionSchema,
  open: conditionSchema.optional(),
})
const mapSchema = z.strictObject({
  kind: z.literal('navigation'),
  version: z.literal(1),
  passages: z.array(passageSchema).min(1).max(8192),
})
export const navigateSchema = z.strictObject({
  kind: z.literal('navigate'),
  map: mapSchema,
  from: expressionSchema,
  to: expressionSchema,
})
export type Navigation = z.infer<typeof mapSchema>
export type Passage = z.infer<typeof passageSchema>
export type Navigate = z.infer<typeof navigateSchema>
export function passage(
  from: number,
  to: number,
  command: string,
  options: { cost?: Expression; open?: Condition } = {},
): Passage {
  return {
    kind: 'passage',
    from,
    to,
    command,
    cost: options.cost ?? 1,
    ...(options.open && { open: options.open }),
  }
}
export function navigation(...parts: Part<Passage | Navigation>[]): Navigation {
  return {
    kind: 'navigation',
    version: 1,
    passages: parts.flat().flatMap((p) => (p.kind === 'navigation' ? p.passages : [p])),
  }
}
export const navigate = (map: Navigation, from: Expression, to: Expression): Navigate => ({
  kind: 'navigate',
  map,
  from,
  to,
})

export type DecisionNode =
  | Navigate
  | { kind: 'perform'; command: string; value?: EventValue }
  | { kind: 'consider'; condition: Condition; action: DecisionNode }
  | { kind: 'selector'; choices: DecisionNode[] }
  | { kind: 'onRejection'; action: DecisionNode; code: string; fallback: DecisionNode }

const node: z.ZodType<DecisionNode> = z.lazy(() =>
  z.discriminatedUnion('kind', [
    navigateSchema,
    z.strictObject({ kind: z.literal('perform'), command: id, value: eventValueSchema.optional() }),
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

export const perform = (command: string, value?: EventValue): DecisionNode => ({
  kind: 'perform',
  command,
  ...(value !== undefined && { value }),
})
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
